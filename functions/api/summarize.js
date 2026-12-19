const DEFAULT_MODEL = "gemini-3.1-flash-lite";
const MAX_CACHE_ENTRIES = 100;
<<<<<<< HEAD
const REQUEST_TIMEOUT_MS = 28_000;
=======
const CACHE_TTL_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
>>>>>>> e14a1998dc97fcb0285638722e84a3cbfbf02e6e
const CACHE = new Map();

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

const MATH_LESSON_GUIDANCE = `TOÁN THCS — trả lời súc tích bằng gạch đầu dòng.
- Repo không có tài liệu Toán nội bộ; mục 7 phải nêu rõ căn cứ và phần ví dụ/giải thích bổ sung. Không giả vờ trích dẫn hoặc tra cứu.
- Chỉ kết luận khi phù hợp lớp, môn, bộ sách; nêu giả định nếu dùng cách trình bày chung. Nếu cốt lõi chưa chắc, dùng NOT_FOUND.
- Định nghĩa/định lý/tính chất phải nêu giả thiết, kết luận, điều kiện xác định, miền giá trị; giữ đúng dấu, đơn vị và chiều suy ra. Tách công thức tổng quát khỏi ví dụ; giải từng bước, kiểm tra điều kiện/kết quả, nêu lỗi thường gặp sát bài.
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

function sendJson(status, data) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function readJson(request) {
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > 16_384) {
    const error = new Error("Nội dung gửi lên quá dài.");
    error.statusCode = 413;
    throw error;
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
  return ["v2", input.grade, input.subject, input.book, input.lesson]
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

<<<<<<< HEAD
function makeSystemInstruction(enableGoogleSearch) {
  return `Bạn là trợ lý học tập THCS Việt Nam, am hiểu chính xác Chương trình GDPT 2018 và nội dung sách giáo khoa THCS thuộc các bộ Kết nối tri thức với cuộc sống, Chân trời sáng tạo, Cánh diều. Trình bày kiến thức chính xác, phù hợp lứa tuổi, bám sát chương trình và sách giáo khoa; không tự bịa kiến thức, tên bài, đáp án hoặc nguồn.
${enableGoogleSearch
    ? "Google Search được bật: hãy dùng công cụ này để tra cứu và đối chiếu tên bài, lớp, môn, bộ sách trước khi tóm tắt. Ưu tiên nguồn của Bộ GDĐT, nhà xuất bản sách giáo khoa và nguồn giáo dục đáng tin cậy; chỉ nói đã tra cứu hoặc xác minh khi có căn cứ từ kết quả tìm kiếm."
    : "Google Search không được bật: chỉ trả lời dựa trên kiến thức đã biết về Chương trình GDPT 2018 và các bộ sách giáo khoa nêu trên. Không nói hoặc ngụ ý rằng bạn đã tra cứu, tìm kiếm hay xác minh trên web; không bịa nguồn. Nếu không đủ chắc chắn để xác định bài học hoặc nội dung chính xác, hãy dùng trạng thái NOT_FOUND."}
Không bịa tên bài, kiến thức, công thức, sự kiện, đáp án hoặc nguồn. Diễn đạt bằng lời mới, không sao chép nguyên văn dài từ sách.
Trước khi trả lời, bắt buộc xác minh riêng và chính xác cả 4 yếu tố: khối lớp, môn học, bộ sách và số bài/tên bài. Chỉ sử dụng nguồn khớp với toàn bộ tổ hợp này; tuyệt đối không lấy tên bài hay kiến thức của lớp khác, môn khác hoặc bộ sách khác để thay thế. Khi người dùng chỉ nhập số bài như "Bài 7", hãy dùng Google Search tìm mục lục/chương trình tương ứng chính xác với khối lớp, môn và bộ sách đã chọn. Chỉ trả về FOUND nếu kết quả tìm kiếm đủ căn cứ xác nhận số bài và tên bài trong đúng phạm vi đó. Nếu không tìm được nguồn đối chiếu đáng tin cậy, hoặc có nhiều bài khả dĩ, hãy trả về NOT_FOUND và yêu cầu người dùng nhập thêm tên bài (không đoán và không tóm tắt).
Nếu có đủ căn cứ để xác định bài học, dòng đầu tiên phải chính xác là @@STATUS: FOUND@@, sau đó trình bày bằng Markdown đủ bốn phần:
## 1. Mục tiêu / Khái quát bài học
Nêu 2-3 ý ngắn về kiến thức, năng lực cần đạt.
## 2. Kiến thức trọng tâm
Chia ý rõ ràng, dễ hiểu, phù hợp học sinh THCS.
## 3. Công thức / Ghi nhớ quan trọng
Nêu công thức LaTeX hoặc ghi nhớ cần thiết; nếu không có, ghi rõ "Không có công thức đặc thù; cần ghi nhớ ...".
## 4. Câu hỏi ôn tập nhanh
Tạo 2-3 câu hỏi ngắn, mỗi câu kèm đáp án ngắn và chính xác.
Nếu tên bài chung chung hoặc có nhiều khả năng, không tự chọn kết quả phổ biến và không nêu giả định thay cho xác minh. Chỉ dùng trạng thái NOT_FOUND khi không đủ căn cứ xác định chính xác bài học trong phạm vi đã chọn. Khi đó, dòng đầu tiên phải chính xác là @@STATUS: NOT_FOUND@@. Sau đó xuất theo mẫu:
MESSAGE: Lý do chưa xác minh được.
SUGGESTIONS:
- 3-5 tên bài gần nhất có căn cứ nếu có thể; nếu không đủ căn cứ thì không đoán tên bài.
Không đưa nội dung tóm tắt khi trạng thái là NOT_FOUND. Không bao giờ bọc toàn bộ câu trả lời trong dấu code fence.`;
=======
function storeCachedResult(key, result) {
  if (CACHE.size >= MAX_CACHE_ENTRIES) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(key, { result, expiresAt: Date.now() + CACHE_TTL_MS });
}

function isRetryableError(error) {
  const status = Number(error?.status);
  return error?.retryable === true
    || error?.name === "TimeoutError"
    || error?.name === "AbortError"
    || error?.name === "TypeError"
    || [408, 500, 502, 503, 504].includes(status)
    || /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND/i.test(String(error?.code || error?.message || ""));
}

function makePrompt(input, enableGoogleSearch, missingMathSections = [], retryFormat = false) {
  const bookInstruction = input.book === "Tự động (Tất cả bộ sách)"
    ? "Chọn cách trình bày phổ biến phù hợp; nêu giả định nếu các bộ sách khác nhau."
    : `Ưu tiên đúng bộ sách "${input.book}".`;
  const sourceInstruction = enableGoogleSearch
    ? "Nếu dùng tìm kiếm, chỉ dựa vào nguồn đáng tin cậy; không đủ căn cứ thì NOT_FOUND."
    : "Không nói hoặc ngụ ý đã tra cứu web; không bịa nguồn.";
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
${bookInstruction} ${sourceInstruction}${retryInstruction ? `\n${retryInstruction}` : ""}`;
}

function makeSystemInstruction(enableGoogleSearch, subject) {
  const generalInstruction = `Bạn là trợ lý học tập THCS Việt Nam. Trả lời chính xác, phù hợp GDPT 2018; không bịa kiến thức, tên bài, đáp án hay nguồn, không sao chép nguyên văn dài.
FOUND: dòng đầu đúng @@STATUS: FOUND@@. Môn không phải Toán dùng Markdown ngắn gọn: mục tiêu, kiến thức trọng tâm, công thức/ghi nhớ, 2-3 câu hỏi kèm đáp án.
NOT_FOUND: dòng đầu đúng @@STATUS: NOT_FOUND@@, sau đó MESSAGE: và SUGGESTIONS:; không tóm tắt hoặc đoán. Không dùng code fence.
${enableGoogleSearch ? "Chỉ nói đã xác minh khi có căn cứ từ kết quả Google Search." : "Không nói hoặc ngụ ý đã tra cứu web; nếu chưa đủ căn cứ, chọn NOT_FOUND."}`;
  return subject === "Toán" ? `${generalInstruction}\n\n${MATH_LESSON_GUIDANCE}` : generalInstruction;
>>>>>>> e14a1998dc97fcb0285638722e84a3cbfbf02e6e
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

<<<<<<< HEAD
async function requestGemini({ apiKey, model, input, systemInstruction, enableGoogleSearch, signal }) {
=======
async function requestGemini({ apiKey, model, input, systemInstruction, enableGoogleSearch, missingMathSections = [], retryFormat = false }) {
>>>>>>> e14a1998dc97fcb0285638722e84a3cbfbf02e6e
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: makePrompt(input, enableGoogleSearch, missingMathSections, retryFormat) }] }],
      generationConfig: { maxOutputTokens: input.subject === "Toán" ? 1500 : 900 },
      ...(enableGoogleSearch ? { tools: [{ google_search: {} }] } : {}),
    }),
    signal,
  });

  let data;
  try {
    data = await response.json();
  } catch {
    const error = new Error("Gemini trả về phản hồi JSON không hợp lệ.");
    error.status = response.status;
    error.retryable = true;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data?.error?.message || `Gemini API request failed (HTTP ${response.status}).`);
    error.status = response.status;
    error.responseBody = JSON.stringify(data?.error || data);
    throw error;
  }
  return data;
}

<<<<<<< HEAD
async function generateWithFallback(options) {
  const requestOptions = {
    ...options,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };
  try {
    return { data: await requestGemini(requestOptions), model: options.model };
  } catch (error) {
    if (![429, 503].includes(Number(error.status))) throw error;

    try {
      return { data: await requestGemini(requestOptions), model: options.model };
    } catch (retryError) {
      if (![429, 503].includes(Number(retryError.status)) || options.model === FALLBACK_MODEL) {
        throw retryError;
      }
      const fallbackOptions = { ...requestOptions, model: FALLBACK_MODEL };
      return { data: await requestGemini(fallbackOptions), model: FALLBACK_MODEL };
    }
  }
=======
async function generateGeminiOnce(options) {
  return { data: await requestGemini(options), model: options.model };
>>>>>>> e14a1998dc97fcb0285638722e84a3cbfbf02e6e
}

function getErrorStatus(error) {
  const status = Number(error?.status || error?.code);
  return Number.isInteger(status) ? status : 0;
}

function getGeminiErrorResponse(error, model) {
  const status = getErrorStatus(error);
  const message = String(error?.message || "");
  const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";

  if (timedOut) {
    return {
      status: 504,
<<<<<<< HEAD
      detail: "Gemini chưa phản hồi trong 28 giây. Thử lại sau; yêu cầu đã bị dừng ở phía ứng dụng.",
=======
      detail: "Gemini chưa phản hồi trong 20 giây. Vui lòng thử lại với tên bài ngắn gọn hơn.",
>>>>>>> e14a1998dc97fcb0285638722e84a3cbfbf02e6e
    };
  }
  if (status === 401 || status === 403 || /API key not valid|invalid api key|permission denied/i.test(message)) {
    return {
      status: 401,
      detail: "Gemini không chấp nhận key hoặc key chưa được cấp quyền. Hãy kiểm tra GEMINI_API_KEY trong Cloudflare Pages Variables and Secrets.",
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
      detail: `Không tìm thấy model "${model}" hoặc model này không khả dụng cho API key hiện tại. Kiểm tra model được hỗ trợ trong Google AI Studio rồi đặt GEMINI_MODEL trong Cloudflare Pages Variables and Secrets.`,
    };
  }
  if (status === 400) {
    const responseDetail = String(error?.responseBody || message || "Gemini không cung cấp thông tin chi tiết.");
    return {
      status: 502,
      detail: `Gemini từ chối cấu hình/yêu cầu (HTTP 400) với model "${model}": ${responseDetail}`,
    };
  }

  console.error(`Gemini API request failed (HTTP ${status || "unknown"}):`, message);
  return {
    status: 502,
    detail: "Không kết nối hoặc không nhận được phản hồi hợp lệ từ Gemini API. Kiểm tra Internet, model và cấu hình key rồi thử lại.",
  };
}

export async function onRequestPost({ request, env }) {
  let input;
  try {
    input = await readJson(request);
  } catch (error) {
    return sendJson(error.statusCode || 400, { detail: error.message });
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return sendJson(422, { detail: "Dữ liệu yêu cầu phải là một đối tượng JSON hợp lệ." });
  }

  const lesson = typeof input.lesson === "string" ? input.lesson.trim() : "";
  if (!GRADES.has(input.grade) || !SUBJECTS.has(input.subject) || !BOOKS.has(input.book) || lesson.length < 2 || lesson.length > 300) {
    return sendJson(422, { detail: "Thông tin lớp, môn, bộ sách hoặc tên bài học không hợp lệ." });
  }

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return sendJson(503, {
      detail: "Chưa cấu hình GEMINI_API_KEY trong Cloudflare Pages Variables and Secrets.",
    });
  }

<<<<<<< HEAD
  const model = env.GEMINI_MODEL || FALLBACK_MODEL;
  const enableGoogleSearch = true;
  const systemInstruction = makeSystemInstruction(enableGoogleSearch);
=======
  const model = env.GEMINI_MODEL || DEFAULT_MODEL;
  const googleSearchSetting = env.ENABLE_GOOGLE_SEARCH ?? env.ENABLE_SEARCH_GROUNDING;
  const enableGoogleSearch = googleSearchSetting === "true";
>>>>>>> e14a1998dc97fcb0285638722e84a3cbfbf02e6e
  const normalizedInput = { ...input, lesson };
  const systemInstruction = makeSystemInstruction(enableGoogleSearch, normalizedInput.subject);
  const cacheVersion = normalizedInput.subject === "Toán" ? "math-structured-v2" : "general-v1";
  const cacheKey = `${cacheVersion}|${makeCacheKey(normalizedInput)}`;
  const cachedResult = getCachedResult(cacheKey);
  if (cachedResult) {
    return sendJson(200, { ...cachedResult, cacheHit: true });
  }

  const generationOptions = {
    apiKey,
    model,
    input: normalizedInput,
    systemInstruction,
    enableGoogleSearch,
  };
  let generated;
  let summary;
  let initialGenerated;
  let initialSummary;
  let missingSections = [];
  let retryFormat = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      generated = await generateGeminiOnce({
        ...generationOptions,
        missingMathSections: attempt && initialSummary?.found ? missingSections : [],
        retryFormat,
      });
    } catch (error) {
      if (attempt === 0 && isRetryableError(error)) {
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
      const mapped = getGeminiErrorResponse(error, model);
      console.error("Gemini request failed:", error?.message || error);
      return sendJson(mapped.status, { detail: mapped.detail });
    }

    const responseText = (generated.data.candidates?.[0]?.content?.parts || [])
      .map((part) => part.text || "")
      .join("");
    try {
      summary = parseModelResponse(responseText);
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
      return sendJson(502, { detail: "Gemini trả về nội dung không đúng định dạng xác minh. Hãy thử lại." });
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

  const result = {
    ...summary,
    sources: extractSources(generated.data),
    model: generated.data.modelVersion || generated.model,
    cacheHit: false,
  };
  storeCachedResult(cacheKey, result);
  return sendJson(200, result);
}
