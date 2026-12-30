# Báo cáo bài tập: Một yêu cầu hỏng làm cả web tắt (ex02/app)

## 1. Nguyên nhân gốc & dòng lỗi nguyên văn

Ban đầu `npm test` qua cả **26/26** bài test (xem [01-baseline-tests.txt](evidence/01-baseline-tests.txt)), nhưng máy chủ vẫn sập khi nhận yêu cầu có JSON hỏng, rỗng hoặc `null` vì `JSON.parse(raw)` và destructuring không được bảo vệ trong hàm `async` của `createServer(...)`. Ở Node.js v22.18.0, Promise rejection không được bắt làm tiến trình máy chủ thoát hẳn (`exit code 1`).

Các dòng lỗi nguyên văn ghi nhận khi tái hiện trước khi sửa (chi tiết đầy đủ ở [02-reproduce-before-fix.txt](evidence/02-reproduce-before-fix.txt)):

1. **`POST /api/bookings` với body `{bad`** (`server/index.js:110:23`):
   ```text
   SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)
       at JSON.parse (<anonymous>)
       at Server.<anonymous> (file:///.../ex02/app/server/index.js:110:23)
   ```
2. **`POST /api/bookings` với body rỗng `""`** (`server/index.js:110:23`):
   ```text
   SyntaxError: Unexpected end of JSON input
       at JSON.parse (<anonymous>)
       at Server.<anonymous> (file:///.../ex02/app/server/index.js:110:23)
   ```
3. **`POST /api/bookings` với body `null`** (`server/index.js:112:7`):
   ```text
   TypeError: Cannot destructure property 'roomId' of 'body' as it is null.
       at Server.<anonymous> (file:///.../ex02/app/server/index.js:112:7)
   ```
4. **`PATCH /api/bookings/1/cancel` và `POST /api/bookings/1/cancel` với body `{bad`** (`server/index.js:201:27`):
   ```text
   SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)
       at JSON.parse (<anonymous>)
       at Server.<anonymous> (file:///.../ex02/app/server/index.js:201:27)
   ```
5. **Lỗi cùng kiểu âm thầm (không sập nhưng sai nghiệp vụ):**
   - `PATCH /api/bookings/1/cancel` với body `null` không báo 400 mà âm thầm hủy lịch (`200 {"ok":true,"id":1,"status":"cancelled","cancelledIds":[1]}`).
   - `PATCH /api/bookings/1/reschedule` đã bọc `try/catch` cho `JSON.parse`, nhưng dùng `(raw.trim() && JSON.parse(raw)) || {}` nên khi gửi rỗng `""` hoặc `null` lại biến thành `{}` và báo `"Giờ kết thúc phải sau giờ bắt đầu"` thay vì `"Dữ liệu không hợp lệ"`.

## 2. Bảng thử nghiệm trước khi sửa

Thực hiện chạy `server/index.js` bằng Node.js v22.18.0 với CSDL tạm (`DB_PATH` riêng để không làm bẩn `server/data.db`), gửi từng dữ liệu sai và gọi lại `GET /api/health` để kiểm tra máy chủ còn sống hay không (nguồn: [02-reproduce-before-fix.txt](evidence/02-reproduce-before-fix.txt)):

| STT | Đường gọi | Dữ liệu gửi | Máy chủ trả | Còn chạy? | Lỗi ghi nhận |
|---|---|---|---|---|---|
| 1 | Đặt lịch (`POST /api/bookings`) | `{bad` | Không trả lời (`ECONNRESET`) | Không (exit 1) | `SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)` |
| 2 | Đặt lịch (`POST /api/bookings`) | `(để trống)` | Không trả lời (`ECONNRESET`) | Không (exit 1) | `SyntaxError: Unexpected end of JSON input` |
| 3 | Đặt lịch (`POST /api/bookings`) | `null` | Không trả lời (`ECONNRESET`) | Không (exit 1) | `TypeError: Cannot destructure property 'roomId' of 'body' as it is null.` |
| 4 | Đặt lịch (`POST /api/bookings`) | `{}` | `400 {"error":"Thông tin chưa hợp lệ"}` | Có | - |
| 5 | Đặt lịch (`POST /api/bookings`) | `[]` | `400 {"error":"Thông tin chưa hợp lệ"}` | Có | - |
| 6 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `{bad` | Không trả lời (`ECONNRESET`) | Không (exit 1) | `SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)` |
| 7 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `(để trống)` | `200 {"ok":true,"id":1,"status":"cancelled","cancelledIds":[1]}` | Có | - |
| 8 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `null` | `200 {"ok":true,"id":1,"status":"cancelled","cancelledIds":[1]}` | Có | Âm thầm hủy lịch dù gửi `null` |
| 9 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `{}` | `200 {"ok":true,"id":1,"status":"cancelled","cancelledIds":[1]}` | Có | - |
| 10 | Hủy lịch (`POST /api/bookings/1/cancel`) | `{bad` | Không trả lời (`ECONNRESET`) | Không (exit 1) | `SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)` |
| 11 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `{bad` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có | - |
| 12 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `(để trống)` | `400 {"error":"Giờ kết thúc phải sau giờ bắt đầu"}` | Có | Sai thông báo lý do body rỗng |
| 13 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `null` | `400 {"error":"Giờ kết thúc phải sau giờ bắt đầu"}` | Có | Sai thông báo lý do `null` |
| 14 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `{}` | `400 {"error":"Giờ kết thúc phải sau giờ bắt đầu"}` | Có | - |

> Ghi chú: Các tiến trình chạy trước và sau đều in `ExperimentalWarning: SQLite` của Node 22 (cảnh báo tính năng, không phải lỗi).

## 3. Cách sửa (theo TDD: test trượt trước, sửa sau)

1. **Viết test trượt trước** trong [tests/safety.api.test.js](tests/safety.api.test.js):
   - Bổ sung 4 test mới kiểm tra: `POST /api/bookings` (`{bad`, rỗng, `null`, `[]`, `"abc"`, `123`, `{}`), `PATCH`/`POST /api/bookings/:id/cancel` (`{bad`, `null`, `[]`, `"abc"`, `123`, `{"scope":"invalid"}`, `{"scope":123}`), `PATCH /api/bookings/:id/reschedule` (`{bad`, rỗng, `null`, `[]`, `"abc"`, `123`), và hủy lịch với body rỗng mặc định `scope = 'single'`.
   - Chạy `npm test` trước khi sửa: **26 pass, 4 fail** (test đầu tiên gửi `{bad` làm sập máy chủ, 3 test sau gặp `TypeError: fetch failed`). Xem [03-tdd-red-tests.txt](evidence/03-tdd-red-tests.txt).
2. **Sửa toàn bộ đường cùng kiểu lỗi** trong [server/index.js](server/index.js) (xem diff ở [06-git-diff.txt](evidence/06-git-diff.txt)):
   - Thêm hàm dùng chung `isPlainObject` và `readJsonObject(request, {allowEmpty = false})` đọc body an toàn bằng `try/catch`, từ chối JSON sai dạng, `null`, mảng `[]`, kiểu nguyên thủy (`"abc"`, `123`, ...), và body rỗng khi `allowEmpty = false`.
   - Áp dụng `readJsonObject` cho cả 3 nhóm endpoint nhận JSON:
     - `POST /api/bookings` (`allowEmpty: false`) -> trả `400 {"error":"Dữ liệu không hợp lệ"}`.
     - `PATCH` / `POST /api/bookings/:id/cancel` (`allowEmpty: true`, giữ tương thích với body rỗng / `{}` mặc định `scope = 'single'`, từ chối `null`/mảng/nguyên thủy/JSON hỏng và giá trị `scope` ngoài `'single'`/`'following'`) -> trả `400 {"error":"Dữ liệu không hợp lệ"}`.
     - `PATCH /api/bookings/:id/reschedule` (`allowEmpty: false`) -> trả `400 {"error":"Dữ liệu không hợp lệ"}`.
   - Bọc toàn bộ handler `createServer(async (request, response) => { ... })` trong `try/catch` để nếu có lỗi ngoài ý muốn thì ghi log và trả `500 {"error":"Lỗi máy chủ nội bộ"}`, máy chủ không bao giờ tắt.
3. **Chạy lại `npm test`**: **30/30 pass, 0 fail** (xem [04-tdd-green-tests.txt](evidence/04-tdd-green-tests.txt)).

## 4. Bảng kiểm lại đúng các dữ liệu sau khi sửa

Nguồn: [05-verify-after-fix.txt](evidence/05-verify-after-fix.txt)

| STT | Đường gọi | Dữ liệu gửi | Máy chủ trả | Còn chạy? |
|---|---|---|---|---|
| 1 | Đặt lịch (`POST /api/bookings`) | `{bad` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 2 | Đặt lịch (`POST /api/bookings`) | `(để trống)` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 3 | Đặt lịch (`POST /api/bookings`) | `null` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 4 | Đặt lịch (`POST /api/bookings`) | `{}` | `400 {"error":"Thông tin chưa hợp lệ"}` | Có |
| 5 | Đặt lịch (`POST /api/bookings`) | `[]` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 6 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `{bad` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 7 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `(để trống)` | `200 {"ok":true,"id":1,"status":"cancelled","cancelledIds":[1]}` | Có |
| 8 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `null` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 9 | Hủy lịch (`PATCH /api/bookings/1/cancel`) | `{}` | `200 {"ok":true,"id":1,"status":"cancelled","cancelledIds":[1]}` | Có |
| 10 | Hủy lịch (`POST /api/bookings/1/cancel`) | `{bad` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 11 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `{bad` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 12 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `(để trống)` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 13 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `null` | `400 {"error":"Dữ liệu không hợp lệ"}` | Có |
| 14 | Đổi giờ (`PATCH /api/bookings/1/reschedule`) | `{}` | `400 {"error":"Giờ kết thúc phải sau giờ bắt đầu"}` | Có |

> Giải thích cho STT 7 và 9: Theo thiết kế gốc của `server/index.js`, `PATCH/POST /api/bookings/:id/cancel` có body tùy chọn (`if (raw.trim())`), nên body rỗng `""` hoặc `{}` mặc định hủy đơn lẻ (`scope: 'single'`). Các dữ liệu sai dạng (`{bad`, `null`, `[]`, kiểu nguyên thủy, `scope` không hợp lệ) đều bị chặn với `400` tiếng Việt và không làm sập máy chủ.
