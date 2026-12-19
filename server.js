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
const ENABLE_GOOGLE_SEARCH = process.env.ENABLE_GOOGLE_SEARCH === "true";
const DEFAULT_ALLOWED_ORIGINS = [
  "https://ai-tom-tat.pages.dev",
  "http://localhost:8788",
  "http://localhost:3000",
];
const ALLOWED_ORIGIN_VALUES = [...new Set([
  ...DEFAULT_ALLOWED_ORIGINS,
  ...(process.env.ALLOWED_ORIGIN || "").split(",").map(normalizeOrigin).filter(Boolean),
])];
const ALLOW_ALL_ORIGINS = ALLOWED_ORIGIN_VALUES.some((origin) => origin.includes("*"));
const ALLOWED_ORIGINS = new Set(ALLOWED_ORIGIN_VALUES);
const ai = API_KEY ? new GoogleGenAI({ apiKey: API_KEY }) : null;
const CACHE = new Map();
const MAX_CACHE_ENTRIES = 100;
const CACHE_TTL_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 50_000;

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

function makeSystemInstruction(enableGoogleSearch, subject) {
  const searchInstruction = enableGoogleSearch
    ? `BẮT BUỘC dùng Google Search Grounding theo ba bước: (1) tra đúng mục lục SGK GDPT 2018 theo khối lớp, môn học, bộ sách và số/tên bài; (2) đối chiếu chéo tên bài, mục tiêu và nội dung chính từ nguồn đáng tin cậy; (3) chỉ tóm tắt bài đã xác minh.`
    : `Google Search Grounding hiện không khả dụng cho yêu cầu này. Không nói hoặc ngụ ý đã tra cứu web; chỉ trả lời khi chắc chắn về nội dung. Nếu chỉ có số bài chung chung hoặc không chắc chắn 100% tên bài theo đúng lớp, môn và bộ sách, hãy dùng NOT_FOUND.`;
  const instruction = `Bạn là trợ lý học tập THCS Việt Nam, am hiểu Chương trình GDPT 2018. Không bịa tên bài, kiến thức, đáp án hoặc nguồn; không sao chép nguyên văn dài từ sách.
BẮT BUỘC xác định đúng và đồng thời cả Khối lớp, Môn học, Bộ sách giáo khoa và Tên bài học. Tuyệt đối không dùng bài của lớp, môn, bộ sách hoặc số bài khác để thay thế.
${searchInstruction}
Nếu không xác minh được đúng bài hoặc còn nghi ngờ tên bài, dòng đầu tiên phải là @@STATUS: NOT_FOUND@@ và MESSAGE phải ghi: "Vui lòng nhập kèm tên bài học đầy đủ để tránh nhầm sang bài của lớp khác". Không đoán và không tóm tắt khi NOT_FOUND.
Khi có đủ căn cứ, dòng đầu tiên là @@STATUS: FOUND@@ và trình bày Markdown phù hợp môn học. Với môn không phải Toán: mục tiêu/khái quát, kiến thức trọng tâm, công thức/ghi nhớ, 2-3 câu hỏi kèm đáp án. Với Toán, tuân thủ hướng dẫn riêng bên dưới. NOT_FOUND phải có MESSAGE: và SUGGESTIONS:; không bọc toàn bộ câu trả lời trong code fence.`;
  return subject === "Toán" ? `${instruction}\n\n${MATH_LESSON_GUIDANCE}` : instruction;
}

const MATH_LESSON_GUIDANCE = `TOÁN THCS — trình bày súc tích bằng gạch đầu dòng.
- Repo không có tài liệu Toán nội bộ. Tại mục 7 nêu rõ căn cứ đã dùng; chỉ dẫn nguồn Google Search nếu thực sự có grounding, nếu không thì nêu rõ chưa tra cứu web. Phân biệt nội dung SGK với phần ví dụ/giải thích bổ sung.
- Chỉ kết luận khi đã xác minh đúng lớp, môn, bộ sách và bài; không nêu giả định thay cho xác minh. Nếu cốt lõi chưa chắc, dùng NOT_FOUND.
- Định nghĩa/định lý/tính chất phải nêu giả thiết, kết luận, điều kiện xác định, miền giá trị; giữ đúng dấu, đơn vị và chiều suy ra. Tách công thức tổng quát khỏi ví dụ; giải từng bước, kiểm tra điều kiện và kết quả, nêu lỗi thường gặp sát bài.
- FOUND dùng đúng thứ tự:
## 1. Mục tiêu bài học
## 2. Khởi động / Kết nối
## 3. Hình thành kiến thức mới
## 4. Ví dụ mẫu & Hướng dẫn giải
## 5. Luyện tập - Vận dụng (2-3 câu, từ cơ bản đến nâng cao, kèm đáp án/gợi ý)
## 6. Tổng kết nhanh / Sơ đồ ý (3-5 gạch đầu dòng)
## 7. Căn cứ và phần bổ sung
Mục 3-6 là cốt lõi; mục 1-2 có thể gộp/lược nếu không phù hợp. Mục 7 luôn ghi rõ căn cứ và phần bổ sung. Không bịa nội dung cho mục thiếu.`;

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
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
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
  return ["v4", input.grade, input.subject, input.book, input.lesson]
    .map(normalizeText)
    .join("|");
}

function getCachedResult(key) {
  const entry = CACHE.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    CACHE.delete(key);
    return null;
  }
  CACHE.delete(key);
  CACHE.set(key, entry);
  return entry.result;
}

function storeCachedResult(key, result) {
  if (CACHE.size >= MAX_CACHE_ENTRIES) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(key, { result, expiresAt: Date.now() + CACHE_TTL_MS });
}

function isRetryableError(error) {
  const status = getErrorStatus(error);
  return error?.name === "TimeoutError"
    || error?.name === "AbortError"
    || error?.name === "TypeError"
    || [408, 500, 502, 503, 504].includes(status)
    || /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND/i.test(String(error?.code || error?.message || ""));
}

function makePrompt(input, missingMathSections = [], retryFormat = false, enableGoogleSearch = ENABLE_GOOGLE_SEARCH) {
  const bookInstruction = input.book === "Tự động (Tất cả bộ sách)"
    ? "Chỉ chọn bộ sách phù hợp nếu có đủ căn cứ."
    : `Chỉ trả lời về bộ sách "${input.book}".`;
  const lookupInstruction = enableGoogleSearch
    ? "Dùng Google Search Grounding tra mục lục trước, rồi đối chiếu tên bài, mục tiêu và nội dung."
    : "Không có Search Grounding; không giả vờ tra cứu. Chỉ trả lời nếu biết chắc bài này thuộc đúng tổ hợp đã nêu.";
  const retryInstruction = [
    missingMathSections.length
      ? `Lần tạo lại duy nhất: bổ sung/đặt tiêu đề rõ cho các mục ${missingMathSections.join(", ")}; giữ nguyên nội dung đúng, không bịa.`
      : "",
    retryFormat
      ? "Lần tạo lại duy nhất: bắt đầu bằng đúng @@STATUS: FOUND@@ hoặc @@STATUS: NOT_FOUND@@ và tuân thủ định dạng yêu cầu."
      : "",
  ].filter(Boolean).join("\n");

  return `Tóm tắt đúng bài học THCS (GDPT 2018), ngắn gọn và bằng gạch đầu dòng.
Lớp: ${input.grade} | Môn: ${input.subject} | Bộ sách: ${input.book}
Bài: ${input.lesson}
${lookupInstruction} ${bookInstruction}
Không dùng thông tin từ lớp, môn, bộ sách hoặc bài khác. Nếu chỉ có số bài và không chắc chắn 100% tên bài, trả về NOT_FOUND với MESSAGE: "Vui lòng nhập kèm tên bài học đầy đủ để tránh nhầm sang bài của lớp khác"; không đoán.${retryInstruction ? `\n${retryInstruction}` : ""}`;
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

function generateGeminiContent(input, missingMathSections = [], retryFormat = false, signal, enableGoogleSearch = ENABLE_GOOGLE_SEARCH) {
  return ai.models.generateContent({
    model: MODEL,
    contents: makePrompt(input, missingMathSections, retryFormat, enableGoogleSearch),
    config: {
      systemInstruction: makeSystemInstruction(enableGoogleSearch, input.subject),
      ...(enableGoogleSearch ? { tools: [{ googleSearch: {} }] } : {}),
      maxOutputTokens: input.subject === "Toán" ? 1500 : 900,
      abortSignal: signal,
    },
  });
}

function getErrorStatus(error) {
  const status = Number(error?.status || error?.code);
  return Number.isInteger(status) ? status : 0;
}

function isGroundingFallbackError(error) {
  return [400, 429].includes(getErrorStatus(error))
    || /RESOURCE_EXHAUSTED/i.test(String(error?.message || ""));
}

async function generateGeminiWithFallback(input, missingMathSections, retryFormat, signal, enableGoogleSearch) {
  try {
    return {
      response: await generateGeminiContent(input, missingMathSections, retryFormat, signal, enableGoogleSearch),
      enableGoogleSearch,
    };
  } catch (error) {
    if (!enableGoogleSearch || !isGroundingFallbackError(error)) throw error;
    console.warn("Google Search Grounding failed; retrying once without grounding:", error?.message || error);
    try {
      return {
        response: await generateGeminiContent(input, missingMathSections, retryFormat, signal, false),
        enableGoogleSearch: false,
      };
    } catch (fallbackError) {
      fallbackError.groundingFallbackAttempted = true;
      throw fallbackError;
    }
  }
}

function getGeminiErrorResponse(error) {
  console.error("Gemini error detail:", error?.message || error);
  const status = getErrorStatus(error);
  const message = String(error?.message || "");
  const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";

  if (timedOut) {
    return {
      status: 504,
      detail: "Gemini chưa phản hồi trong 50 giây. Thử lại sau; yêu cầu đã dừng ở phía ứng dụng.",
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
  const cacheVersion = normalizedInput.subject === "Toán" ? "math-structured-v4" : "general-v3";
  const cacheKey = `${cacheVersion}|${makeCacheKey(normalizedInput)}`;
  const cachedResult = getCachedResult(cacheKey);
  if (cachedResult) {
    return sendJson(response, 200, { ...cachedResult, cacheHit: true }, corsHeaders);
  }

  const geminiSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let enableGoogleSearch = ENABLE_GOOGLE_SEARCH;
  let generated;
  let summary;
  let initialGenerated;
  let initialSummary;
  let missingSections = [];
  let retryFormat = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const generation = await generateGeminiWithFallback(
        normalizedInput,
        attempt && initialSummary?.found ? missingSections : [],
        retryFormat,
        geminiSignal,
        enableGoogleSearch,
      );
      generated = generation.response;
      enableGoogleSearch = generation.enableGoogleSearch;
    } catch (error) {
      if (attempt === 0 && isRetryableError(error) && !error?.groundingFallbackAttempted) {
        console.warn("Retrying transient Gemini request once:", error?.message || error);
        continue;
      }
      if (initialSummary?.found) {
        console.warn("Keeping initial math summary after structure retry failed:", error?.message || error);
        generated = initialGenerated;
        summary = initialSummary;
        missingSections = validateMathSummary(summary.summary);
        break;
      }
      const mapped = getGeminiErrorResponse(error);
      console.error("Gemini error detail:", error?.message || error);
      console.error(`Gemini API request failed (HTTP ${getErrorStatus(error) || "unknown"}).`);
      return sendJson(response, mapped.status, { detail: mapped.detail }, corsHeaders);
    }

    try {
      summary = parseModelResponse(generated.text);
    } catch (error) {
      console.error("Gemini response validation failed:", error.message);
      if (attempt === 0) {
        retryFormat = true;
        continue;
      }
      if (initialSummary?.found) {
        generated = initialGenerated;
        summary = initialSummary;
        missingSections = validateMathSummary(summary.summary);
        break;
      }
      return sendJson(response, 502, { detail: "Gemini trả về nội dung không đúng định dạng xác minh. Hãy thử lại." }, corsHeaders);
    }

    if (attempt === 0) {
      initialGenerated = generated;
      initialSummary = summary;
    }
    if (normalizedInput.subject === "Toán" && summary.found) {
      missingSections = validateMathSummary(summary.summary);
      if (attempt === 0 && missingSections.length) {
        console.warn("Math response missing core sections; retrying once:", missingSections.join(", "));
        continue;
      }
    }
    if (attempt === 1 && !summary.found && initialSummary?.found) {
      console.warn("Structure retry returned NOT_FOUND; keeping the initial math summary.");
      generated = initialGenerated;
      summary = initialSummary;
      missingSections = validateMathSummary(summary.summary);
    }
    break;
  }

  if (normalizedInput.subject === "Toán" && summary.found) {
    summary.summary = normalizeMathSummary(summary.summary, missingSections);
  }

  const sources = extractSources(generated);
  const groundingMetadata = generated.candidates?.[0]?.groundingMetadata || null;
  const result = {
    ...summary,
    sources,
    groundingMetadata,
    model: generated.modelVersion || MODEL,
    cacheHit: false,
  };
  storeCachedResult(cacheKey, result);
  return sendJson(response, 200, result, corsHeaders);
}

const server = http.createServer(async (request, response) => {
  const cors = getCorsConfiguration(request);
  const corsHeaders = cors.headers;
  for (const [name, value] of Object.entries(corsHeaders)) {
    response.setHeader(name, value);
  }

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
      return await summarize(request, response, corsHeaders);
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
