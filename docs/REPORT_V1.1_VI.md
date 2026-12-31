# Báo cáo REVINZO V1.1 — 30/12/2026

V1.1 đã xây dựng và kiểm thử xong. **Bản demo TEST đang chạy trên Cloudflare Free:** <https://revinzo-test.revinzo.workers.dev>, có mã truy cập và
chỉ chứa dữ liệu giả. Chưa có production, chưa gửi email thật, chưa merge vào `main`. ABOOKBEAUTY và Smart Publish không bị động đến.

## Đã hoàn thành

| Phần | Kết quả |
| --- | --- |
| Đăng ký | Phải xác nhận qua email. Hệ thống không để lộ email nào đã có tài khoản |
| Quên mật khẩu | Liên kết dùng một lần, hết hạn sau 30 phút. Đổi xong thì mọi thiết bị bị đăng xuất |
| Xác thực hai bước | Bắt buộc với quản trị viên nền tảng. Mất điện thoại và mã khôi phục: khôi phục sau 3 ngày chờ |
| Đồng ý nhận ưu đãi | Khách tự xác nhận qua email. Khách đã hủy nhận tin thì nhân viên không thể tự bật lại |
| Email | Có bộ kết nối Brevo, theo dõi việc gửi, chặn địa chỉ bị trả lại, trang quản trị email. Mặc định là mô phỏng, gửi thật bị khóa trong mã nguồn. Email tài khoản tách riêng với chiến dịch |
| Ngôn ngữ | Hết lẫn ngôn ngữ, đổi ngôn ngữ ngay trên mọi trang, đã soát toàn bộ câu chữ (chưa phải người bản ngữ) |
| Trang tổng quan | So sánh với kỳ trước, khách theo tình trạng, lượt ghé theo tuần; menu điện thoại gọn hơn |
| Tích điểm và giới thiệu bạn | Điểm theo lượt ghé, đổi quà tại quầy, thẻ tích điểm riêng cho khách (đổi được liên kết), tùy chọn thời hạn điểm, liên kết giới thiệu qua trang QR |
| Yêu cầu đặt lịch | Khách chọn ngày qua liên kết riêng trong tin nhắn hoặc thẻ tích điểm. Bạn chốt giờ và xếp lịch. Chưa tự chọn giờ trống |
| Tài khoản cá nhân | Mỗi người có trang tài khoản riêng, kể cả khi không có doanh nghiệp, và tự xóa được tài khoản. Lời mời đội ngũ gửi qua email (mô phỏng) |
| Tin tự động mới | Mời khách lâu chưa quay lại, chúc mừng sinh nhật |
| Báo cáo và nhóm so sánh | Lượt ghé theo tháng, tỷ lệ quay lại theo dịch vụ và nhân viên; chiến dịch có nhóm ngẫu nhiên không nhận tin để so sánh |
| Nhiều doanh nghiệp | Xem chung một trang, tự thêm doanh nghiệp, dữ liệu tách riêng |
| Bảo mật của nhóm | Chủ có thể bắt buộc cả nhóm đăng nhập hai bước, xem lần đăng nhập sai và sự kiện bảo mật |
| Góp ý và đánh giá | Giao người phụ trách, ghi chú, trả lời khách (mô phỏng); mọi khách đều thấy liên kết đánh giá như nhau |
| Gói dịch vụ | 4 gói với giá tạm thời 0, 19, 39 và 79 €. Quản trị viên đổi được giá, giới hạn và tính năng. Có dùng thử, lịch sử gói và nhắc trước khi hết hạn. Chưa thu tiền |
| Đại lý | Liên kết và mã giới thiệu, khu vực riêng chỉ thấy gói và giá, hoa hồng ước tính. Chưa chi trả |
| Tài khoản quản trị riêng | Tạo bằng liên kết dùng một lần, mật khẩu chỉ người dùng biết, bắt buộc hai bước, tự đăng xuất sau 12 giờ. Tài khoản demo không bao giờ có quyền này |
| Quản trị nền tảng | Tìm doanh nghiệp, lọc yêu cầu, đặt gói và ngày hết hạn, nhật ký thao tác |
| Mô phỏng | Thử 8 mô-đun chưa xây dựng với người không có thật, tách hẳn khỏi dữ liệu của bạn |
| Đọc dữ liệu | Tổng quan và báo cáo ghi nhớ kết quả đến khi dữ liệu thay đổi: từ 14.006 còn 18 dòng, từ 80.016 còn 7 dòng (1.000 khách) |
| Tốc độ | Đo với 1.000, 10.000 và 50.000 khách; trang tổng quan ở 10.000 khách nhanh hơn khoảng 4 lần |
| Kết nối thật | Bộ kết nối Brevo và Twilio đã viết nhưng bị khóa trong mã nguồn, chưa từng gửi thật |
| Tác vụ nền | Có giới hạn theo gói Cloudflare, tự tiếp tục khi dở dang, chia lượt công bằng giữa các doanh nghiệp |
| Môi trường TEST | Đã cấu hình `revinzo-test` và `revinzo-test-db`, có mã truy cập cho người thử nghiệm và bước kiểm tra trước khi triển khai |

## Kiểm thử

| Kiểm tra | Kết quả |
| --- | --- |
| Typecheck, lint | Không lỗi |
| Unit và integration | 385/385 đạt |
| Trình duyệt (máy tính, máy tính bảng, điện thoại, bốn ngôn ngữ) | 79/79 đạt |
| Build, dry-run cho TEST | Đạt |
| `npm audit` | 0 lỗ hổng đã biết |
| Phục hồi | Làm hỏng cơ sở dữ liệu ở từng bước gửi: không gửi trùng. Khôi phục bản sao lưu cục bộ: 50 bảng giống hệt |
| Quay lui | Mã nguồn cũ chạy được trên cơ sở dữ liệu mới |

## Cloudflare Free có đủ không?

**Đủ cho demo với vài người thử, chưa đủ tin cậy cho sử dụng thật.** Gói Free cho 10 ms CPU mỗi yêu cầu, còn băm mật khẩu cần khoảng 168 ms. Đo trên
bản thật: đăng nhập cách nhau 5 giây đạt 14/14, đăng nhập dồn dập đạt 16/18. Khi bị Cloudflare chặn, ứng dụng báo máy chủ đang quá tải và
mời thử lại sau một phút. Mức an toàn của mật khẩu được giữ nguyên.

Khi cần nâng lên Workers Paid (từ 5 USD/tháng): bật gói, đổi hai dòng cấu hình, triển khai lại. Không phải xây lại, không mất dữ liệu. Số
liệu đầy đủ: [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md).

## Lỗi bảo mật đã sửa

- Liên kết hủy nhận tin trong tin nhắn cũ bị hỏng sau khi gộp hồ sơ khách.
- Nhân viên ghi nhận đồng ý có thể xóa mất lựa chọn hủy nhận tin của khách.
- Xác nhận và hủy nhận tin đến cùng lúc có thể bật lại quảng cáo.
- Người mời có thể tạo tài khoản trên email của người khác rồi khóa họ bằng xác thực hai bước.
- Có thể che cảnh báo đổi mật khẩu bằng cách dùng hết hạn mức email.
- Kết nối IPv6 có thể vượt qua giới hạn số lần thử.

Việc rà soát do chính bên phát triển (một AI) thực hiện. **Đây không phải đánh giá bảo mật độc lập.**

## Còn hạn chế

- Bản TEST mới được thử bởi một người với ít dữ liệu. Bộ kết nối Brevo chưa từng gọi đến Brevo thật.
- Nhiều yêu cầu giả từ nhiều mạng có thể dùng hết hạn mức email trong ngày. Cần chặn thêm ở Cloudflare trước khi mở đăng ký công khai.
- Doanh nghiệp khoảng 50.000 khách có dữ liệu thay đổi liên tục vẫn cần Workers Paid (ước tính).
- Bản dịch tiếng Việt, Hà Lan và Slovakia chưa được người bản ngữ kiểm tra.
- 8 trong 22 mô-đun mới chỉ có mô phỏng. Giá là tạm thời, chưa có thanh toán và hóa đơn.

## Cần bạn thực hiện

1. Xem [đề xuất giá và đại lý](COMMERCIAL_PLAN_VI.md) rồi quyết định.
2. Gia hạn API token trước 05/01/2027 nếu còn cần triển khai. Bản demo đang chạy không cần token.
3. Sau này: tài khoản Brevo miễn phí và tên miền gửi của riêng bạn (các bước trong DEPLOYMENT, mục *Brevo, only after approval*).
4. Xem Pull Request.

Không gửi token hoặc khóa bí mật qua chat hay GitHub. Hướng dẫn từng bước: [DEPLOYMENT.md](DEPLOYMENT.md).
