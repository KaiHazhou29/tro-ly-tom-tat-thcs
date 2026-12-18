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
const ALLOWED_ORIGIN_VALUES = (process.env.ALLOWED_ORIGIN || "")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);
const ALLOW_ALL_ORIGINS = ALLOWED_ORIGIN_VALUES.length === 0
  || ALLOWED_ORIGIN_VALUES.some((origin) => origin.includes("*"));
const ALLOWED_ORIGINS = new Set(ALLOWED_ORIGIN_VALUES);
const GOOGLE_SEARCH_SETTING = process.env.ENABLE_GOOGLE_SEARCH ?? process.env.ENABLE_SEARCH_GROUNDING;
const ENABLE_GOOGLE_SEARCH = GOOGLE_SEARCH_SETTING === "true";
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
Nếu có đủ căn cứ để xác định bài học, dòng đầu tiên phải chính xác là @@STATUS: FOUND@@. Với môn không phải Toán, trình bày bằng Markdown đủ bốn phần:
## 1. Mục tiêu / Khái quát bài học
Nêu 2-3 ý ngắn về kiến thức, năng lực cần đạt.
## 2. Kiến thức trọng tâm
Chia ý rõ ràng, dễ hiểu, phù hợp học sinh THCS.
## 3. Công thức / Ghi nhớ quan trọng
Nêu công thức LaTeX hoặc ghi nhớ cần thiết; nếu không có, ghi rõ "Không có công thức đặc thù; cần ghi nhớ ...".
## 4. Câu hỏi ôn tập nhanh
Tạo 2-3 câu hỏi ngắn, mỗi câu kèm đáp án ngắn và chính xác.
Nếu môn là Toán, các hướng dẫn Toán riêng trong yêu cầu người dùng thay thế cấu trúc bốn phần này.
Nếu tên bài chung chung hoặc có nhiều khả năng, trước hết ưu tiên lớp, môn và bộ sách người dùng đã chọn. Chỉ chọn và tóm tắt kết quả phổ biến/phù hợp nhất khi có đủ căn cứ; nêu rõ giả định và gợi ý người dùng ghi rõ thêm tên bài/lớp/môn. Chỉ dùng trạng thái NOT_FOUND khi không đủ căn cứ xác định kết quả phù hợp trong phạm vi đã chọn. Khi đó, dòng đầu tiên phải chính xác là @@STATUS: NOT_FOUND@@. Sau đó xuất theo mẫu:
MESSAGE: Lý do chưa xác minh được.
SUGGESTIONS:
- 3-5 tên bài gần nhất có căn cứ nếu có thể; nếu không đủ căn cứ thì không đoán tên bài.
Không đưa nội dung tóm tắt khi trạng thái là NOT_FOUND. Không bao giờ bọc toàn bộ câu trả lời trong dấu code fence.`;

const MATH_LESSON_GUIDANCE = `QUY TẮC RIÊNG CHO MÔN TOÁN THCS:
Repo hiện được rà soát không có tệp dữ liệu bài học, giáo án hoặc sách giáo khoa để làm nguồn nội bộ. CACHE trong ứng dụng chỉ lưu đầu ra AI tạm thời, không phải tài liệu đã kiểm chứng và không được dùng làm căn cứ. Không được nói đã đọc, trích dẫn hoặc xác minh tài liệu nội bộ nếu tài liệu đó không thực sự được cung cấp trong ngữ cảnh.
Khi không có trích đoạn nguồn cụ thể, hãy ghi rõ ở mục 7 rằng repo hiện không có tài liệu Toán nội bộ phù hợp; phân biệt kiến thức chắc chắn với phần giải thích/ví dụ do bạn bổ sung. Không tạo tên file, số trang, nguồn, định lý, công thức hoặc ký hiệu. Nếu không chắc chắn về nội dung toán học cốt lõi, hãy dùng NOT_FOUND thay vì đoán.
Chỉ tạo bản tóm tắt Toán khi xác định được bài phù hợp với lớp, bộ sách và yêu cầu; nếu chọn một cách trình bày chung giữa các bộ sách, nói rõ giả định. Trình bày mọi định nghĩa/định lý/tính chất kèm đầy đủ giả thiết, kết luận, điều kiện xác định và miền giá trị; phân biệt mệnh đề thuận, đảo và tương đương, không đổi chiều suy ra. Giữ đúng dấu, ngoặc, đơn vị khi có ý nghĩa và điều kiện áp dụng. Kiểm tra từng phép biến đổi, nghiệm và ví dụ trước khi trả lời.
Tách công thức tổng quát khỏi ví dụ minh họa. Ví dụ mẫu phải nêu tư duy và các bước biến đổi, nêu điều kiện trước khi dùng công thức/định lý, rồi kiểm tra kết quả. Nêu lỗi THCS hay mắc sát bài (như bẫy dấu, thiếu điều kiện, chia cho biểu thức có thể bằng 0, nhầm chiều suy ra); không liệt kê lỗi không liên quan.
Khi FOUND, dùng đúng thứ tự và tiêu đề Markdown sau:
## 1. Mục tiêu bài học
Nêu kiến thức trọng tâm và kỹ năng cần đạt.
## 2. Khởi động / Kết nối
Một câu hỏi hoặc tình huống gợi mở ngắn, đúng kiến thức.
## 3. Hình thành kiến thức mới
Chia mục nhỏ; phát biểu định nghĩa/định lý/tính chất với giả thiết, kết luận, điều kiện xác định và miền giá trị thích hợp. Giải thích ký hiệu và phân biệt công thức tổng quát.
## 4. Ví dụ mẫu & Hướng dẫn giải
Một ví dụ phù hợp cấp lớp, trình bày từng bước và có kiểm tra điều kiện/kết quả.
## 5. Luyện tập - Vận dụng
Đưa 2-3 câu từ cơ bản đến nâng cao, đánh số 1., 2., 3., kèm đáp án ngắn hoặc gợi ý tự kiểm tra; chỉ ra lỗi thường gặp liên quan.
## 6. Tổng kết nhanh / Sơ đồ ý
Đúng 3-5 gạch đầu dòng ngắn.
## 7. Căn cứ và phần bổ sung
Ghi rõ tài liệu nội bộ có/không có trong ngữ cảnh, nguồn ngoài nếu đã thực sự tra cứu, và phần giải thích/ví dụ nào là bổ sung. Không giả làm nội dung trích từ sách.
Ưu tiên đúng thứ tự tiêu đề. Các mục 3, 4, 5, 6 là phần cốt lõi cần tách rõ; mục tiêu, khởi động và căn cứ là mục phụ, có thể gộp hoặc lược bỏ nếu không phù hợp. Không tự bịa nội dung cho mục bị thiếu. Dùng ký hiệu/LaTeX chuẩn và thống nhất; không viết công thức gây nhầm miền xác định.`;

const MATH_SUMMARY_SECTIONS = [
  { key: "objectives", heading: "## 1. Mục tiêu bài học", aliases: ["muc tieu bai hoc", "muc tieu"] },
  { key: "warmup", heading: "## 2. Khởi động / Kết nối", aliases: ["khoi dong ket noi", "khoi dong", "ket noi"] },
  {
    key: "knowledge",
    heading: "## 3. Hình thành kiến thức mới",
    aliases: ["hinh thanh kien thuc moi", "kien thuc trong tam", "kien thuc can nho", "kien thuc moi", "noi dung chinh", "kien thuc"],
    required: true,
  },
  {
    key: "example",
    heading: "## 4. Ví dụ mẫu & Hướng dẫn giải",
    aliases: ["vi du mau huong dan giai", "vi du va huong dan giai", "vi du huong dan giai", "vi du mau", "vi du", "huong dan giai"],
    required: true,
  },
  {
    key: "practice",
    heading: "## 5. Luyện tập - Vận dụng",
    aliases: ["luyen tap van dung", "bai tap van dung", "luyen tap", "bai tap", "van dung"],
    required: true,
  },
  {
    key: "recap",
    heading: "## 6. Tổng kết nhanh / Sơ đồ ý",
    aliases: ["tong ket nhanh so do y", "tong ket", "so do y", "ghi nho nhanh", "ghi nho"],
    required: true,
  },
  { key: "evidence", heading: "## 7. Căn cứ và phần bổ sung", aliases: ["can cu va phan bo sung", "can cu", "nguon tham khao", "tai lieu tham khao"] },
];

function sendJson(response, status, data, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(JSON.stringify(data));
}

function normalizeOrigin(origin) {
  return String(origin || "").trim().replace(/\/+$/, "");
}

function getCorsConfiguration(request) {
  const origin = normalizeOrigin(request.headers.origin);
  const allowed = !origin || ALLOW_ALL_ORIGINS || ALLOWED_ORIGINS.has(origin);
  const headers = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (allowed && (origin || ALLOW_ALL_ORIGINS)) {
    headers["Access-Control-Allow-Origin"] = ALLOW_ALL_ORIGINS ? "*" : origin;
  }
  return { allowed, headers };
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

function makePrompt(input, missingMathSections = []) {
  const bookInstruction = input.book === "Tự động (Tất cả bộ sách)"
    ? "Đối chiếu nội dung tương ứng với các bộ sách phổ biến; nêu rõ nếu nội dung khác nhau giữa các bộ khi có đủ căn cứ."
    : ENABLE_GOOGLE_SEARCH
      ? `Ưu tiên xác minh đúng bộ sách "${input.book}".`
      : `Ưu tiên nội dung đúng với bộ sách "${input.book}".`;
  const verificationInstruction = ENABLE_GOOGLE_SEARCH
    ? "Dùng Google Search để xác minh đúng lớp, môn và bộ sách; ưu tiên trang chính thức của chương trình/nhà xuất bản. Nếu kết quả tìm kiếm không đủ để xác nhận, hãy dùng trạng thái NOT_FOUND và nêu rõ giới hạn. Gợi ý 3-5 tên bài gần đúng chỉ khi có căn cứ tra cứu; không tự đoán."
    : "Dựa chính xác vào kiến thức Chương trình GDPT 2018 và sách giáo khoa THCS của các bộ Kết nối tri thức với cuộc sống, Chân trời sáng tạo, Cánh diều. Không khẳng định hoặc ngụ ý đã tìm kiếm/xác minh trên web, không bịa nguồn. Nếu không đủ chắc chắn về bài học hoặc nội dung, hãy dùng trạng thái NOT_FOUND và nêu rõ giới hạn. Chỉ gợi ý tên bài gần đúng khi có căn cứ; không tự đoán.";
  const mathInstruction = input.subject === "Toán" ? `\n\n${MATH_LESSON_GUIDANCE}` : "";
  const retryInstruction = input.subject === "Toán" && missingMathSections.length
    ? `\n\nLẦN TẠO LẠI DUY NHẤT: Phản hồi trước chưa trình bày rõ các mục: ${missingMathSections.join(", ")}. Giữ nguyên kết luận và nội dung toán học đúng; hãy chia rõ phần kiến thức trọng tâm, ví dụ/cách giải, luyện tập và tổng kết bằng các tiêu đề dễ nhận diện. Không bỏ nội dung có ích và không tự thêm định lý/công thức chưa chắc chắn. Các mục mục tiêu, khởi động hoặc căn cứ có thể gộp/bỏ nếu không phù hợp.`
    : "";

  return `Hãy xác định bài học trong Chương trình GDPT 2018 Việt Nam với thông tin sau:
Khối lớp: ${input.grade}
Môn học: ${input.subject}
Bộ sách giáo khoa: ${input.book}
Tên bài học hoặc nội dung chỉ định: ${input.lesson}

${bookInstruction}
${verificationInstruction}${mathInstruction}${retryInstruction}`;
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

function normalizeMathHeading(line) {
  return line
    .trim()
    .replace(/^#{1,6}\s*/, "")
    .replace(/^\*\*(.*?)\*\*$/, "$1")
    .replace(/^\d+(?:\.\d+)*\s*[.):\-]?\s*/, "")
    .replace(/^[ivxlcdm]+[.)]\s*/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function findMathSection(line) {
  const normalized = normalizeMathHeading(line);
  return MATH_SUMMARY_SECTIONS.find((section) => section.aliases.some(
    (alias) => normalized === alias || normalized.startsWith(`${alias} `),
  ));
}

function validateMathSummary(body) {
  const sectionsWithContent = new Set();
  let currentSection = null;
  let currentSectionHasContent = false;

  for (const line of body.split(/\r?\n/)) {
    const section = findMathSection(line);
    if (section) {
      if (currentSection && currentSectionHasContent) sectionsWithContent.add(currentSection);
      currentSection = section.key;
      currentSectionHasContent = false;
    } else if (currentSection && line.trim()) {
      currentSectionHasContent = true;
    }
  }
  if (currentSection && currentSectionHasContent) sectionsWithContent.add(currentSection);

  return MATH_SUMMARY_SECTIONS
    .filter((section) => section.required && !sectionsWithContent.has(section.key))
    .map((section) => section.heading.replace(/^##\s*\d+[.)]?\s*/, ""));
}

function normalizeMathSummary(body, missingSections = []) {
  const normalized = body.split(/\r?\n/).map((line) => {
    const section = findMathSection(line);
    if (!section) return line;
    const normalizedHeading = normalizeMathHeading(line);
    return section.aliases.includes(normalizedHeading) ? section.heading : line;
  }).join("\n").trim();

  if (!missingSections.length) return normalized;
  const note = `> **Lưu ý về cấu trúc:** Gemini chưa tách rõ ${missingSections.join(", ")} sau một lần tạo lại. Nội dung hiện có được giữ nguyên; hãy đối chiếu hoặc bổ sung các mục còn thiếu trước khi sử dụng.`;
  const missingHeadings = missingSections
    .map((section) => `- **${section}:** Chưa được trình bày rõ trong phản hồi của Gemini.`);
  return `${note}\n\n${normalized}\n\n## Mục cần bổ sung\n${missingHeadings.join("\n")}`;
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

function generateGeminiContent(input, missingMathSections = []) {
  return ai.models.generateContent({
    model: MODEL,
    contents: makePrompt(input, missingMathSections),
    config: {
      systemInstruction: input.subject === "Toán"
        ? `${SYSTEM_INSTRUCTION}\n\n${MATH_LESSON_GUIDANCE}`
        : SYSTEM_INSTRUCTION,
      ...(ENABLE_GOOGLE_SEARCH ? { tools: [{ googleSearch: {} }] } : {}),
      maxOutputTokens: 3000,
      abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  });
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
  const cacheVersion = normalizedInput.subject === "Toán" ? "math-structured-v2" : "general-v1";
  const cacheKey = `${cacheVersion}|${makeCacheKey(normalizedInput)}`;
  const cachedResult = CACHE.get(cacheKey);
  if (cachedResult) {
    CACHE.delete(cacheKey);
    CACHE.set(cacheKey, cachedResult);
    return sendJson(response, 200, { ...cachedResult, cacheHit: true }, corsHeaders);
  }

  let generated;
  try {
    generated = await generateGeminiContent(normalizedInput);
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
    return sendJson(response, 502, { detail: "Gemini trả về nội dung không đúng định dạng xác minh. Hãy thử lại." }, corsHeaders);
  }

  if (normalizedInput.subject === "Toán" && summary.found) {
    let missingSections = validateMathSummary(summary.summary);
    if (missingSections.length) {
      console.warn("Math response missing core sections; retrying once:", missingSections.join(", "));
      try {
        const retryGenerated = await generateGeminiContent(normalizedInput, missingSections);
        const retrySummary = parseModelResponse(retryGenerated.text);
        if (retrySummary.found) {
          generated = retryGenerated;
          summary = retrySummary;
          missingSections = validateMathSummary(summary.summary);
        } else {
          console.warn("Math structure retry returned NOT_FOUND; keeping the initial summary.");
        }
      } catch (error) {
        console.error("Math structure retry failed:", error?.message || error);
      }
    }
    summary.summary = normalizeMathSummary(summary.summary, missingSections);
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
  const cors = getCorsConfiguration(request);
  const corsHeaders = cors.headers;

  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders);
    return response.end();
  }

  if (!cors.allowed) {
    return sendJson(response, 403, { detail: "Origin không được phép truy cập API." }, corsHeaders);
  }

  try {
    const url = new URL(request.url, `http://${HOST}:${PORT}`);
    if (request.method === "GET" && url.pathname === "/") {
      try {
        const html = await fs.readFile(path.join(__dirname, "public", "index.html"));
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          ...corsHeaders,
        });
        response.end(html);
      } catch (error) {
        console.error("Could not read index.html:", error.message);
        sendJson(response, 500, { detail: "Không đọc được index.html." }, corsHeaders);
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
    sendJson(response, 404, { detail: "Không tìm thấy đường dẫn." }, corsHeaders);
  } catch (error) {
    console.error("Unhandled request error:", error);
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    sendJson(response, 500, { detail: "Đã xảy ra lỗi máy chủ. Vui lòng thử lại." }, corsHeaders);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`App listening on ${HOST}:${PORT}`);
  console.log(`Gemini model: ${MODEL}`);
  if (!API_KEY) console.warn("GEMINI_API_KEY is missing from the environment.");
});
