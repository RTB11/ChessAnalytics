# Phòng phân tích cờ

App phân tích các ván chess.com của KeqingLover_RTB: thống kê, xem lại ván bằng Stockfish 18 và luyện lại những thế đã đi sai.

## Mở trên Windows

1. Bấm **Code → Download ZIP** rồi giải nén (hoặc `git clone`).
2. Bấm đúp **MoApp.bat**. App mở trong trình duyệt tại `http://localhost:8765`.
3. Giữ cửa sổ đen mở khi dùng app, đóng nó để tắt.

Không cần cài thêm gì. Nếu Windows hiện cảnh báo với tệp tải từ mạng, bấm **More info → Run anyway**.

## Bản trên máy có gì khác

- Mỗi lần mở, app tự tải ván mới từ chess.com và chấm ngay trên máy. Bấm **Thêm ván mới** để tải lại.
- Ván mới và tiến độ luyện tập lưu trong trình duyệt của máy này, không đồng bộ với bản trên Claude.
- HLV AI cần Claude nên chỉ có trên [bản trên Claude](https://claude.ai/artifact/6EmDt5D1uAHrsNANgMDBYr) (chỉ chủ tài khoản mở được).

## Dùng cho tài khoản khác

Đổi `USER` ở đầu `app.js` và thay nội dung `data/games.json` bằng `[]`. Lần mở đầu tiên sẽ chấm toàn bộ ván nên khá lâu.

## Thành phần bên ngoài

- [Stockfish.js 18](https://github.com/nmrugg/stockfish.js), GPLv3 (`engine/COPYING.txt`)
- [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause (`lib/chess.js.LICENSE.txt`)
- Quân cờ cburnett của Colin M.L. Burnett, GPLv2+
