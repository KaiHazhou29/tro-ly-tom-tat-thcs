const FALLBACK_MODEL = "gemini-3.1-flash-lite";
const MAX_CACHE_ENTRIES = 100;
const REQUEST_TIMEOUT_MS = 28_000;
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

function makePrompt(input, enableGoogleSearch) {
  const bookInstruction = input.book === "Tự động (Tất cả bộ sách)"
    ? "Đối chiếu nội dung tương ứng với các bộ sách phổ biến; nêu rõ nếu nội dung khác nhau giữa các bộ khi có đủ căn cứ."
    : enableGoogleSearch
      ? `Ưu tiên xác minh đúng bộ sách "${input.book}".`
      : `Ưu tiên nội dung đúng với bộ sách "${input.book}".`;
  const verificationInstruction = enableGoogleSearch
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

async function requestGemini({ apiKey, model, input, systemInstruction, enableGoogleSearch, signal }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: makePrompt(input, enableGoogleSearch) }] }],
      generationConfig: { maxOutputTokens: 3000 },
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
      detail: "Gemini chưa phản hồi trong 28 giây. Thử lại sau; yêu cầu đã bị dừng ở phía ứng dụng.",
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

  const model = env.GEMINI_MODEL || FALLBACK_MODEL;
  const enableGoogleSearch = true;
  const systemInstruction = makeSystemInstruction(enableGoogleSearch);
  const normalizedInput = { ...input, lesson };
  const cacheKey = makeCacheKey(normalizedInput);
  const cachedResult = CACHE.get(cacheKey);
  if (cachedResult) {
    CACHE.delete(cacheKey);
    CACHE.set(cacheKey, cachedResult);
    return sendJson(200, { ...cachedResult, cacheHit: true });
  }

  let generated;
  try {
    generated = await generateWithFallback({
      apiKey,
      model,
      input: normalizedInput,
      systemInstruction,
      enableGoogleSearch,
    });
  } catch (error) {
    const mapped = getGeminiErrorResponse(error, model);
    console.error("Gemini request failed:", error?.message || error);
    return sendJson(mapped.status, { detail: mapped.detail });
  }

  const responseText = (generated.data.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || "")
    .join("");
  let summary;
  try {
    summary = parseModelResponse(responseText);
  } catch (error) {
    console.error("Gemini response validation failed:", error.message);
    return sendJson(502, { detail: "Gemini trả về nội dung chưa đúng định dạng xác minh. Hãy thử lại." });
  }

  const result = {
    ...summary,
    sources: extractSources(generated.data),
    model: generated.data.modelVersion || generated.model,
    cacheHit: false,
  };
  if (CACHE.size >= MAX_CACHE_ENTRIES) {
    CACHE.delete(CACHE.keys().next().value);
  }
  CACHE.set(cacheKey, result);
  return sendJson(200, result);
}
