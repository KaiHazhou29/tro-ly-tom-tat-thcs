const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs/promises");
const dotenv = require("dotenv");
const { GoogleGenAI } = require("@google/genai");

dotenv.config({ path: path.join(__dirname, ".env") });

const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
const API_KEY = process.env.GEMINI_API_KEY?.trim();
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";
const ENABLE_GOOGLE_SEARCH = process.env.ENABLE_GOOGLE_SEARCH === "true";
const ai = API_KEY ? new GoogleGenAI({ apiKey: API_KEY }) : null;
const CACHE = new Map();
const MAX_CACHE_ENTRIES = 100;
const REQUEST_TIMEOUT_MS = 180_000;

const GRADES = new Set(["Lớp 6", "Lớp 7", "Lớp 8", "Lớp 9"]);
const SUBJECTS = new Set([
  "Toán",
  "Ngữ văn",
  "Khoa học tự nhiên",
  "Lịch sử và Địa lí",
  "Tiếng Anh",
  "Giáo dục công dân",
  "Tin học",
  "Công nghệ",
]);
const BOOKS = new Set([
  "Tự động (Tất cả bộ sách)",
  "Kết nối tri thức với cuộc sống",
  "Chân trời sáng tạo",
  "Cánh diều",
]);

const SYSTEM_INSTRUCTION = `Bạn là trợ lý học tập THCS Việt Nam, am hiểu chính xác Chương trình GDPT 2018 và nội dung sách giáo khoa THCS thuộc các bộ Kết nối tri thức với cuộc sống, Chân trời sáng tạo, Cánh diều. Trình bày kiến thức chính xác, phù hợp lứa tuổi, bám sát chương trình và sách giáo khoa; không tự bịa kiến thức, tên bài, đáp án hoặc nguồn.
${ENABLE_GOOGLE_SEARCH
    ? "Google Search được bật: hãy dùng công cụ này để tra cứu và đối chiếu tên bài, lớp, môn, bộ sách trước khi tóm tắt. Ưu tiên nguồn của Bộ GDĐT, nhà xuất bản sách giáo khoa và nguồn giáo dục đáng tin cậy; chỉ nói đã tra cứu hoặc xác minh khi có căn cứ từ kết quả tìm kiếm."
    : "Google Search không được bật: chỉ trả lời dựa trên kiến thức đã biết về Chương trình GDPT 2018 và các bộ sách giáo khoa nêu trên. Không nói hoặc ngụ ý rằng bạn đã tra cứu, tìm kiếm hay xác minh trên web; không bịa nguồn. Nếu không đủ chắc chắn để xác định bài học hoặc nội dung chính xác, hãy dùng trạng thái NOT_FOUND."}
Không bịa tên bài, kiến thức, công thức, sự kiện, đáp án hoặc nguồn. Diễn đạt bằng lời mới, không sao chép nguyên văn dài từ sách.
Nếu có đủ căn cứ để xác định bài học, dòng đầu tiên phải chính xác là @@STATUS: FOUND@@, sau đó trình bày bằng Markdown đủ bốn phần:
## 1. Mục tiêu / Khái quát bài học
Nêu 2-3 ý ngắn về kiến thức, năng lực cần đạt.
## 2. Kiến thức trọng tâm
Chia ý rõ ràng, dễ hiểu, phù hợp học sinh THCS.
## 3. Công thức / Ghi nhớ quan trọng
Nêu công thức LaTeX hoặc ghi nhớ cần thiết; nếu không có, ghi rõ "Không có công thức đặc thù; cần ghi nhớ ...".
## 4. Câu hỏi ôn tập nhanh
Tạo 2-3 câu hỏi ngắn, mỗi câu kèm đáp án ngắn và chính xác.
Nếu tên bài chung chung hoặc có nhiều khả năng, trước hết ưu tiên lớp, môn và bộ sách người dùng đã chọn. Chỉ chọn và tóm tắt kết quả phổ biến/phù hợp nhất khi có đủ căn cứ; nêu rõ giả định và gợi ý người dùng ghi rõ thêm tên bài/lớp/môn. Chỉ dùng trạng thái NOT_FOUND khi không đủ căn cứ xác định kết quả phù hợp trong phạm vi đã chọn. Khi đó, dòng đầu tiên phải chính xác là @@STATUS: NOT_FOUND@@. Sau đó xuất theo mẫu:
MESSAGE: Lý do chưa xác minh được.
SUGGESTIONS:
- 3-5 tên bài gần nhất có căn cứ nếu có thể; nếu không đủ căn cứ thì không đoán tên bài.
Không đưa nội dung tóm tắt khi trạng thái là NOT_FOUND. Không bao giờ bọc toàn bộ câu trả lời trong dấu code fence.`;

function sendJson(response, status, data, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(JSON.stringify(data));
}

function getCorsHeaders(request) {
  const origin = request.headers.origin;
  if (!origin) return {};
  if (ALLOWED_ORIGIN !== "*" && origin !== ALLOWED_ORIGIN) return null;

  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN === "*" ? "*" : origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body, "utf8") > 16_384) {
      const error = new Error("Nội dung gửi lên quá dài.");
      error.statusCode = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Dữ liệu yêu cầu không phải JSON hợp lệ.");
    error.statusCode = 400;
    throw error;
  }
}

function normalizeText(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function makeCacheKey(input) {
  return [input.grade, input.subject, input.book, input.lesson]
    .map(normalizeText)
    .join("|");
}

function makePrompt(input) {
  const bookInstruction = input.book === "Tự động (Tất cả bộ sách)"
    ? "Đối chiếu nội dung tương ứng với các bộ sách phổ biến; nêu rõ nếu nội dung khác nhau giữa các bộ khi có đủ căn cứ."
    : ENABLE_GOOGLE_SEARCH
      ? `Ưu tiên xác minh đúng bộ sách "${input.book}".`
      : `Ưu tiên nội dung đúng với bộ sách "${input.book}".`;
  const verificationInstruction = ENABLE_GOOGLE_SEARCH
    ? "Dùng Google Search để xác minh đúng lớp, môn và bộ sách; ưu tiên trang chính thức của chương trình/nhà xuất bản. Nếu kết quả tìm kiếm không đủ để xác nhận, hãy dùng trạng thái NOT_FOUND và nêu rõ giới hạn. Gợi ý 3-5 tên bài gần đúng chỉ khi có căn cứ tra cứu; không tự đoán."
    : "Dựa chính xác vào kiến thức Chương trình GDPT 2018 và sách giáo khoa THCS của các bộ Kết nối tri thức với cuộc sống, Chân trời sáng tạo, Cánh diều. Không khẳng định hoặc ngụ ý đã tìm kiếm/xác minh trên web, không bịa nguồn. Nếu không đủ chắc chắn về bài học hoặc nội dung, hãy dùng trạng thái NOT_FOUND và nêu rõ giới hạn. Chỉ gợi ý tên bài gần đúng khi có căn cứ; không tự đoán.";

  return `Hãy xác định bài học trong Chương trình GDPT 2018 Việt Nam với thông tin sau:
Khối lớp: ${input.grade}
Môn học: ${input.subject}
Bộ sách giáo khoa: ${input.book}
Tên bài học hoặc nội dung chỉ định: ${input.lesson}

${bookInstruction}
${verificationInstruction}`;
}

function extractSources(responseData) {
  const sources = [];
  const seen = new Set();
  for (const candidate of responseData.candidates || []) {
    const chunks = candidate.groundingMetadata?.groundingChunks || [];
    for (const chunk of chunks) {
      const web = chunk.web;
      if (!web?.uri) continue;
      try {
        const parsed = new URL(web.uri);
        if (!["http:", "https:"].includes(parsed.protocol) || seen.has(parsed.href)) continue;
        seen.add(parsed.href);
        sources.push({ url: parsed.href, title: web.title || parsed.hostname });
      } catch {
        continue;
      }
    }
  }
  return sources.slice(0, 10);
}

function parseModelResponse(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Gemini không trả về nội dung văn bản.");
  }

  const lines = text.trim().split(/\r?\n/);
  const status = lines.shift()?.trim();
  const body = lines.join("\n").trim();

  if (status === "@@STATUS: FOUND@@") {
    if (!body) throw new Error("Gemini trả về bản tóm tắt trống.");
    return { found: true, summary: body, message: "", suggestions: [] };
  }

  if (status === "@@STATUS: NOT_FOUND@@") {
    const messageMatch = body.match(/^MESSAGE:\s*(.+)$/im);
    const suggestionsSection = body.split(/^SUGGESTIONS:\s*$/im)[1] || "";
    const suggestions = suggestionsSection
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*[-*]\s+(.+?)\s*$/)?.[1])
      .filter(Boolean)
      .slice(0, 5);
    return {
      found: false,
      summary: "",
      message: messageMatch?.[1]?.trim() || "Chưa đủ căn cứ để xác minh bài học.",
      suggestions,
    };
  }

  throw new Error("Gemini trả về định dạng không hợp lệ; không tìm thấy trạng thái xác minh.");
}

function getErrorStatus(error) {
  const status = Number(error?.status || error?.code);
  return Number.isInteger(status) ? status : 0;
}

function getGeminiErrorResponse(error) {
  console.error("Gemini error detail:", error?.message || error);
  const status = getErrorStatus(error);
  const message = String(error?.message || "");
  const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";

  if (timedOut) {
    return {
      status: 504,
      detail: "Gemini chưa phản hồi trong 3 phút. Thử lại sau; yêu cầu đã bị dừng ở phía ứng dụng.",
    };
  }
  if (status === 401 || status === 403 || /API key not valid|invalid api key|permission denied/i.test(message)) {
    return {
      status: 401,
      detail: "Gemini không chấp nhận key hoặc key chưa được cấp quyền. Hãy kiểm tra GEMINI_API_KEY bằng API key tạo tại Google AI Studio.",
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(message)) {
    return {
      status: 429,
      detail: "Gemini API đã vượt giới hạn lượt gọi hoặc quota của gói hiện tại. Chờ quota được làm mới, giảm số lần tra cứu hoặc kiểm tra giới hạn/billing của project Google AI Studio.",
    };
  }
  if (status === 404 || /model .*not found|not supported for generatecontent/i.test(message)) {
    return {
      status: 502,
      detail: `Không tìm thấy model "${MODEL}" hoặc model này không khả dụng cho API key hiện tại. Kiểm tra model được hỗ trợ trong Google AI Studio rồi đặt GEMINI_MODEL.`,
    };
  }
  if (status === 400) {
    const responseDetail = message || "Gemini không cung cấp thông tin chi tiết.";
    return {
      status: 502,
      detail: `Gemini từ chối cấu hình/yêu cầu (HTTP 400) với model "${MODEL}": ${responseDetail}`,
    };
  }

  console.error(`Gemini API request failed (HTTP ${status || "unknown"}).`);
  return {
    status: 502,
    detail: "Không kết nối hoặc không nhận được phản hồi hợp lệ từ Gemini API. Kiểm tra Internet, model và cấu hình key rồi thử lại.",
  };
}

async function summarize(request, response, corsHeaders) {
  let input;
  try {
    input = await readJson(request);
  } catch (error) {
    return sendJson(response, error.statusCode || 400, { detail: error.message }, corsHeaders);
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return sendJson(response, 422, { detail: "Dữ liệu yêu cầu phải là một đối tượng JSON hợp lệ." }, corsHeaders);
  }

  const lesson = typeof input.lesson === "string" ? input.lesson.trim() : "";
  if (!GRADES.has(input.grade) || !SUBJECTS.has(input.subject) || !BOOKS.has(input.book) || lesson.length < 2 || lesson.length > 300) {
    return sendJson(response, 422, { detail: "Thông tin lớp, môn, bộ sách hoặc tên bài học không hợp lệ." }, corsHeaders);
  }

  if (!API_KEY || !ai) {
    return sendJson(response, 503, {
      detail: "Chưa cấu hình GEMINI_API_KEY trong biến môi trường của server. Hãy thêm Gemini API key từ Google AI Studio.",
    }, corsHeaders);
  }

  const normalizedInput = { ...input, lesson };
  const cacheKey = makeCacheKey(normalizedInput);
  const cachedResult = CACHE.get(cacheKey);
  if (cachedResult) {
    CACHE.delete(cacheKey);
    CACHE.set(cacheKey, cachedResult);
    return sendJson(response, 200, { ...cachedResult, cacheHit: true }, corsHeaders);
  }

  let generated;
  try {
    generated = await ai.models.generateContent({
      model: MODEL,
      contents: makePrompt(normalizedInput),
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        ...(ENABLE_GOOGLE_SEARCH ? { tools: [{ googleSearch: {} }] } : {}),
        maxOutputTokens: 3000,
        abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    });
  } catch (error) {
    const mapped = getGeminiErrorResponse(error);
    console.error("Gemini error detail:", error?.message || error);
    console.error(`Gemini API request failed (HTTP ${getErrorStatus(error) || "unknown"}).`);
    return sendJson(response, mapped.status, { detail: mapped.detail }, corsHeaders);
  }

  let summary;
  try {
    summary = parseModelResponse(generated.text);
  } catch (error) {
    console.error("Gemini response validation failed:", error.message);
    return sendJson(response, 502, { detail: "Gemini trả về nội dung chưa đúng định dạng xác minh. Hãy thử lại." }, corsHeaders);
  }

  const result = {
    ...summary,
    sources: extractSources(generated),
    model: generated.modelVersion || MODEL,
    cacheHit: false,
  };
  if (CACHE.size >= MAX_CACHE_ENTRIES) {
    CACHE.delete(CACHE.keys().next().value);
  }
  CACHE.set(cacheKey, result);
  return sendJson(response, 200, result, corsHeaders);
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${HOST}:${PORT}`);
  const isApiRoute = url.pathname === "/api/health" || url.pathname === "/api/summarize";
  const corsHeaders = isApiRoute ? getCorsHeaders(request) : null;

  if (isApiRoute && !corsHeaders) {
    return sendJson(response, 403, { detail: "Origin không được phép truy cập API." });
  }
  if (isApiRoute && request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders);
    return response.end();
  }

  if (request.method === "GET" && url.pathname === "/") {
    try {
      const html = await fs.readFile(path.join(__dirname, "public", "index.html"));
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(html);
    } catch (error) {
      console.error("Could not read index.html:", error.message);
      sendJson(response, 500, { detail: "Không đọc được index.html." });
    }
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/health") {
    return sendJson(response, 200, {
      ready: Boolean(API_KEY),
      provider: "Google Gemini",
      model: MODEL,
      cacheEntries: CACHE.size,
    }, corsHeaders);
  }
  if (request.method === "POST" && url.pathname === "/api/summarize") {
    return summarize(request, response, corsHeaders);
  }
  sendJson(response, 404, { detail: "Không tìm thấy đường dẫn." }, corsHeaders || {});
});

server.listen(PORT, HOST, () => {
  console.log(`App listening on ${HOST}:${PORT}`);
  console.log(`Gemini model: ${MODEL}`);
  if (!API_KEY) console.warn("GEMINI_API_KEY is missing from the environment.");
});
