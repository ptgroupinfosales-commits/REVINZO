# Đề xuất gói thương mại REVINZO

Ngày 29/12/2026. **Đây là đề xuất, chưa phải bảng giá.** Chưa có thanh toán, hóa đơn hay giá nào được bật trong ứng dụng. Chủ dự án quyết định.

## 1. Đối thủ

Số liệu lấy từ kết quả tìm kiếm ngày 29/12/2026, không mở được trực tiếp trang giá. Một số nguồn mâu thuẫn nhau, và giá có thể khác theo nước.
**Hãy mở từng trang để kiểm tra trước khi dùng các con số này.**

| Sản phẩm | Giá tìm thấy | Ghi chú |
| --- | --- | --- |
| [Fresha](https://www.fresha.com/pricing) | 19,95 USD/tháng cho một người; 14,95 USD/nhân viên/tháng cho nhóm | Gói phân tích thêm 9,95 USD/nhân viên; [tin tiếp thị khoảng 0,08 USD](https://glossgenius.com/blog/fresha-pricing) |
| [Salonized](https://help.salonized.com/en/articles/572113-what-are-salonized-plans-and-pricings) | Pro 59 €/tháng chưa VAT, gồm 1 nhân viên | Thêm nhân viên 7,50 €; giảm 10 % khi trả năm. Nguồn khác ghi 19/35/55 € |
| [Treatwell](https://pabau.com/de/blog/treatwell-kosten/) | Đức: 39 hoặc 49 €/tháng | 35 % hoa hồng cho lần đặt đầu tiên qua sàn |
| [Booksy](https://biz.booksy.com/comparison/vagaro-vs-square) | 29,99 đến 34,99 USD/tháng | Gồm 2.000 SMS tiếp thị |
| [Mangomint](https://www.mangomint.com/pricing/) | 120 USD + 10 USD/người | Tiếp thị thêm từ 30 USD |
| [Loopy Loyalty](https://www.capterra.com/p/160859/Loopy-Loyalty/pricing/) | 25 đến 95 USD/tháng | Chỉ thẻ tích điểm |
| [Boomerangme](https://boomerangme.com/pricing) | Gói đại lý 214 đến 259 USD/tháng | [Gồm 3 tài khoản con](https://boomerangme.com/who-its-for/agencies), thêm 15 USD/tài khoản |

**Nhận xét.** Phần lớn đối thủ bán *đặt lịch*. REVINZO không có đặt lịch riêng, nên không nên bán như một phần mềm thay thế. REVINZO là lớp *giữ khách*
đặt cạnh hệ thống sẵn có, gần với nhóm 25 đến 95 USD của thẻ tích điểm. Tính tiền theo cửa hàng, không theo nhân viên, là khác biệt dễ hiểu.

## 2. Gói đề xuất

**Trạng thái 29/12/2026:** các giá 0, 19, 39 và 79 € đang dùng trên TEST như giá tạm thời. Không thu tiền.

Giá chưa gồm VAT. Trả năm: tặng 2 tháng.

| | Free | Starter | Growth | Pro |
| --- | --- | --- | --- | --- |
| Giá mỗi tháng | 0 € | 19 € | 39 € | 79 € |
| Khách hàng | 100 | 1.000 | 10.000 | Không giới hạn\* |
| Thành viên nhóm | 2 | 5 | 15 | Không giới hạn |
| Email mỗi tháng | 100 | 1.000 | 5.000 | 20.000 |
| Tính năng | Hồ sơ, đồng ý, QR, phân tích | + Tăng trưởng, tin tự động, góp ý, link đánh giá | + Tích điểm, giới thiệu bạn, đồng bộ | Tất cả tính năng đã có |

- Giới hạn khách, thành viên và tính năng khớp với ứng dụng hiện tại. Riêng số tin trong ứng dụng đang là 10.000 (Growth) và 50.000 (Pro). Tôi đề
  xuất hạ xuống 5.000 và 20.000 vì chi phí email, xem mục 3. Quản trị viên đổi được tại Nền tảng → Gói và giá.
- \*Đã đo tới 50.000 khách mỗi cửa hàng. Trên mức đó cần thỏa thuận riêng.
- Email vượt mức: 3 € cho mỗi 1.000 email.
- Hết hạn gói thì về Free và không xóa dữ liệu. Ứng dụng đã làm như vậy.
- Chỉ bán những gì đã chạy. 8 tính năng mô phỏng không được đưa vào quảng cáo của gói nào.

**SMS và WhatsApp không gồm trong gói.** Giá SMS khác nhau rất nhiều theo nước. Theo Twilio, một SMS khoảng [0,10 đến 0,11 USD ở Hà
Lan](https://www.twilio.com/en-us/sms/pricing/nl), tương tự [ở Bỉ](https://www.twilio.com/en-us/sms/pricing/be), khoảng 0,09 USD ở Slovakia và
[0,16 đến 0,29 USD ở Việt Nam](https://www.twilio.com/en-us/sms/pricing/vn). Bán theo gói trả trước, giá vốn cộng khoảng 25 %, có trần chi tiêu cho mỗi cửa hàng.

## 3. Chi phí và phần còn lại (ước tính)

Giả định, chưa phải số liệu thật:

- Email: 1,40 € cho 1.000, tính theo gói nhỏ của [Brevo](https://www.brevo.com/facts/) (7 € cho 5.000 email). Mua nhiều có thể rẻ hơn.
- Thanh toán: [Stripe](https://stripe.com/en-nl/pricing) 1,5 % + 0,25 € cho thẻ châu Âu, cộng 0,7 % cho thuê bao.
- Khách dùng hết số email của gói.

| Mỗi cửa hàng, mỗi tháng | Starter | Growth | Pro |
| --- | --- | --- | --- |
| Giá | 19,00 € | 39,00 € | 79,00 € |
| Email | 1,40 € | 7,00 € | 28,00 € |
| Thanh toán | 0,67 € | 1,11 € | 1,99 € |
| **Còn lại** | **16,93 €** | **30,89 €** | **49,01 €** |

Phần còn lại phải trả cho hỗ trợ, bán hàng, thuế và công phát triển. Nếu giữ 10.000 email ở Growth thì còn khoảng 23,90 €. Nếu giữ 50.000 email ở Pro thì
chỉ còn khoảng 7 €, nên mức đó không hợp với giá 79 €.

Máy chủ: Workers Paid từ 5 USD/tháng cho cả hệ thống, gồm 25 tỷ dòng đọc và 50 triệu dòng ghi mỗi tháng. Với lượng dữ liệu đã đo, chi phí này nhỏ so với email.
Tôi chưa có số liệu tải thật để tính chính xác hơn.

## 4. Đại lý

| Mô hình | Cách hoạt động | Đề xuất | Đã làm được chưa |
| --- | --- | --- | --- |
| Giới thiệu | Đối tác giới thiệu, REVINZO ký hợp đồng và hỗ trợ | 20 % doanh thu trong 12 tháng | **Đã có:** liên kết và mã giới thiệu, khu vực đại lý, hoa hồng ước tính. Chưa chi trả |
| Bán lại | Đại lý mua sỉ, tự xuất hóa đơn và hỗ trợ bước đầu | Giảm 30 %, từ 5 cửa hàng | Một phần: một tài khoản quản lý được nhiều cửa hàng |
| Thương hiệu riêng | Tên, màu, tên miền của đại lý | 149 €/tháng gồm 5 cửa hàng Growth, thêm 20 €/cửa hàng | **Chưa.** Module 22 mới là mô phỏng |

Nên bắt đầu với mô hình giới thiệu, vì ứng dụng đã hỗ trợ. Chỉ bán thương hiệu riêng sau khi module 22 được làm thật. Đại lý xử lý dữ liệu khách của
cửa hàng, nên cần hợp đồng xử lý dữ liệu do luật sư kiểm tra.

## 5. Các bước ra mắt

1. **Thử nghiệm miễn phí:** 3 đến 5 cửa hàng, gói Pilot, 4 đến 8 tuần. Đo số khách quay lại qua nhóm so sánh.
2. **Trước khi có dữ liệu thật:** Workers Paid, email thật với tên miền đã xác minh, kiểm tra bảo mật độc lập, văn bản pháp lý, người bản ngữ kiểm tra bản dịch.
3. **Bán có hỗ trợ:** xuất hóa đơn bằng tay, quản trị viên đặt gói. Ứng dụng đã có phần đặt gói và ngày hết hạn.
4. **Thanh toán tự động:** khi có khoảng 20 cửa hàng trả tiền. Cần chọn nhà cung cấp và làm phần VAT.

## 6. Bạn cần quyết định

- Giữ mức giá tạm thời hay đổi, và số email của gói Growth và Pro.
- Ra mắt ở nước nào trước. Hà Lan có giá SMS và cách thanh toán rõ hơn; ở Việt Nam giá euro này có thể quá cao và cần khảo sát riêng.
- Chọn mô hình đại lý nào đầu tiên.
