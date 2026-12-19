# Trợ lý Tóm tắt Kiến thức THCS

Trợ lý tóm tắt kiến thức THCS có giao diện tĩnh trong `public/` và API chạy bằng Cloudflare Pages Functions. Functions gọi Gemini REST API trực tiếp, không dùng thư viện Node.js trong runtime Cloudflare Workers. API key chỉ được đọc phía máy chủ, không gửi xuống trình duyệt.

## Deploy lên Cloudflare Pages

1. Kết nối repository với Cloudflare Pages; để trống build command và đặt build output directory là `public` (đã cấu hình trong `wrangler.toml`).
2. Trong **Settings → Variables and Secrets**, thêm `GEMINI_API_KEY` dưới dạng secret. Mặc định `GEMINI_MODEL` là `gemini-3.1-flash-lite`. Google Search Grounding được bật để đối chiếu đúng bài học; model/project cần hỗ trợ tính năng này.
3. Deploy. Pages tự nhận các Functions trong `functions/api/`; endpoint sẵn có là `/api/health` và `/api/summarize`.

Khi chạy Pages Functions cục bộ bằng Wrangler, đặt các giá trị phát triển trong `.dev.vars` (tệp này đã bị Git ignore). Không đưa API key vào mã frontend hoặc commit tệp chứa key.

## Chạy ứng dụng

1. Cài Node.js 22 trở lên.
2. Tạo file `.env` ở thư mục gốc bằng cách sao chép `.env.example`, sau đó điền Gemini API key tạo tại [Google AI Studio](https://aistudio.google.com/apikey):

   ```env
   GEMINI_API_KEY=your_gemini_api_key
   GEMINI_MODEL=gemini-3.1-flash-lite
   ```

   Nếu `.env` đang chứa `CHATGPT_API_KEY` hoặc OpenAI key, không đổi tên/chép key đó thành `GEMINI_API_KEY`; hai loại key không dùng thay thế cho nhau.
3. Mở Terminal tại thư mục dự án và chạy:

   ```powershell
   npm install
   npm start
   ```

4. Mở http://127.0.0.1:8000. Không dùng Go Live vì trang cần Node server để đọc `.env` và gọi Gemini.

Sau khi chỉnh `.env`, dừng server bằng `Ctrl+C` rồi chạy lại `npm start`. Nếu model mặc định không khả dụng cho API key (HTTP 404), kiểm tra danh sách model được cấp quyền trong Google AI Studio và đặt `GEMINI_MODEL` phù hợp.

## Tra cứu, quota và cache

Google Search Grounding luôn được bật để xác minh khối lớp, môn, bộ sách và số/tên bài; nếu không đủ căn cứ, hệ thống yêu cầu tên bài thay vì đoán từ lớp khác. Gemini request có giới hạn tổng thời gian 28 giây, kể cả lần thử lại/fallback. Kết quả được cache trong bộ nhớ (tối đa 100 bài) theo lớp, môn, bộ sách và tên bài đã chuẩn hóa; cache key dùng version mới để loại bỏ kết quả cũ, và cache cũng bị xóa khi server/Worker khởi động lại. Nếu model chính gặp HTTP 503 hoặc 429, Function thử lại rồi fallback sang `gemini-3.1-flash-lite`. Gemini API và Search Grounding có quota/giới hạn theo tài khoản, model và project; không đảm bảo mọi yêu cầu đều miễn phí.

## Bảo mật

`.env`, `.dev.vars`, `node_modules/` và `.wrangler/` bị `.gitignore` loại khỏi Git. Không gửi key lên chat hoặc commit tệp chứa key. Giao diện dùng Tailwind, Marked/DOMPurify và MathJax từ CDN nên cần Internet.
