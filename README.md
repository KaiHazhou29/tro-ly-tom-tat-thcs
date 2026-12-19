# Trợ lý Tóm tắt Kiến thức THCS

Trợ lý có giao diện tĩnh trong `public/`, backend Node.js có thể chạy trên Render và Cloudflare Pages Functions. Cả hai backend đều gọi Gemini phía máy chủ; API key không được gửi xuống trình duyệt. Mặc định model là `gemini-3.1-flash-lite`; Google Search Grounding tắt mặc định và chỉ bật khi `ENABLE_GOOGLE_SEARCH=true`.

## Deploy lên Cloudflare Pages

1. Kết nối repository với Cloudflare Pages; để trống build command và đặt build output directory là `public` (đã cấu hình trong `wrangler.toml`).
2. Trong **Settings → Variables and Secrets**, thêm `GEMINI_API_KEY` dưới dạng secret. Có thể đặt `GEMINI_MODEL`; mặc định là `gemini-3.1-flash-lite`. Chỉ đặt `ENABLE_GOOGLE_SEARCH=true` nếu muốn bật Google Search Grounding.
3. Nếu muốn Pages Functions xử lý API, giữ `API_BASE_URL` rỗng trong `public/index.html`. Nếu dùng Render làm backend, đặt biến này thành URL Render; trên Render đặt `GEMINI_API_KEY`, `GEMINI_MODEL` và `ALLOWED_ORIGIN` thành danh sách origin Pages chính/preview, phân tách bằng dấu phẩy, không có dấu `/` cuối. Để `ALLOWED_ORIGIN` rỗng hoặc chứa `*` sẽ cho phép mọi origin, chỉ nên dùng để thử nghiệm.
4. Deploy. Pages tự nhận các Functions trong `functions/api/`; endpoint sẵn có là `/api/health` và `/api/summarize`.

Khi chạy Pages Functions cục bộ bằng Wrangler, đặt các giá trị phát triển trong `.dev.vars` (tệp này đã bị Git ignore). Không đưa API key vào mã frontend hoặc commit tệp chứa key.

## Chạy backend Node.js cục bộ hoặc trên Render

1. Cài Node.js 22 trở lên.
2. Tạo file `.env` ở thư mục gốc bằng cách sao chép `.env.example`, sau đó điền Gemini API key tạo tại [Google AI Studio](https://aistudio.google.com/apikey):

   ```env
   GEMINI_API_KEY=your_gemini_api_key
   GEMINI_MODEL=gemini-3.1-flash-lite
   ENABLE_GOOGLE_SEARCH=false
   ALLOWED_ORIGIN=https://your-project.pages.dev
   ```

   Nếu `.env` đang chứa `CHATGPT_API_KEY` hoặc OpenAI key, không đổi tên/chép key đó thành `GEMINI_API_KEY`; hai loại key không dùng thay thế cho nhau.
3. Mở Terminal tại thư mục dự án và chạy:

   ```powershell
   npm install
   npm start
   ```

4. Mở http://127.0.0.1:3000. Server dùng `PORT` do Render cung cấp và bind vào `0.0.0.0`; script khởi động là `npm start`.

Sau khi chỉnh `.env`, dừng server bằng `Ctrl+C` rồi chạy lại `npm start`. Nếu model mặc định không khả dụng cho API key (HTTP 404), kiểm tra danh sách model được cấp quyền trong Google AI Studio và đặt `GEMINI_MODEL` phù hợp.

## Tra cứu, quota và cache

Google Search Grounding tắt mặc định; nếu bật nhưng Gemini trả HTTP 400 hoặc 429, backend thử lại một lần không kèm grounding. Không đủ căn cứ để xác định chính xác lớp, môn, bộ sách và tên bài thì hệ thống yêu cầu nhập tên bài đầy đủ thay vì đoán. Backend giới hạn tổng thời gian Gemini ở 50 giây và frontend chờ tối đa 90 giây. Kết quả thành công được cache trong bộ nhớ (tối đa 100 bài) theo lớp, môn, bộ sách và tên bài đã chuẩn hóa; cache key dùng version mới để loại bỏ kết quả cũ. Request thất bại không được cache. Cache bị xóa khi server/Worker khởi động lại. Gemini API và Search Grounding có quota/giới hạn theo tài khoản, model và project; không đảm bảo mọi yêu cầu đều miễn phí.

## Bảo mật

`.env`, `.dev.vars`, `node_modules/` và `.wrangler/` bị `.gitignore` loại khỏi Git. Không gửi key lên chat hoặc commit tệp chứa key. Giao diện dùng Tailwind, Marked/DOMPurify và MathJax từ CDN nên cần Internet.
