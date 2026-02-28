// Netlify Function - Server Side (بيانات Supabase مخفية تماماً عن المستخدم)
// يجلب تعليقات يوتيوب ويحفظها في Supabase ويعيدها للواجهة

const VIDEO_ID = "6_9ZiuONXt0";

// بيانات Supabase تُقرأ من متغيرات البيئة في Netlify (غير مرئية للمستخدم)
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;

const SUPABASE_HEADERS = {
  "Content-Type": "application/json",
  "apikey": SUPABASE_KEY,
  "Authorization": `Bearer ${SUPABASE_KEY}`,
};

// ── جلب كل التعليقات المحفوظة من Supabase ──
async function fetchStoredComments() {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/comments?order=created_at.asc&limit=50000`,
    { headers: SUPABASE_HEADERS }
  );
  return res.ok ? await res.json() : [];
}

// ── حفظ تعليق جديد في Supabase (يتجاهل المكرر تلقائياً) ──
async function saveComment(youtube_id, author, message) {
  // التوقيت العراقي UTC+3
  const iraqTime = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();

  await fetch(`${SUPABASE_URL}/rest/v1/comments`, {
    method: "POST",
    headers: { ...SUPABASE_HEADERS, "Prefer": "resolution=ignore-duplicates" },
    body: JSON.stringify({ youtube_id, author, message, created_at: iraqTime }),
  });
}

// ── جلب التعليقات الجديدة من يوتيوب ──
async function fetchYouTubeChat() {
  const pageRes = await fetch(`https://www.youtube.com/watch?v=${VIDEO_ID}`, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });

  const html = await pageRes.text();

  // استخراج المفتاح الداخلي ليوتيوب
  const keyMatch = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
  const internalKey = keyMatch ? keyMatch[1] : "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";

  // استخراج ytInitialData
  const tag = "var ytInitialData = ";
  const si = html.indexOf(tag);
  if (si === -1) return [];

  let depth = 0, ei = si + tag.length, end = ei;
  for (let i = ei; i < html.length; i++) {
    if (html[i] === "{") depth++;
    else if (html[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }

  const ytData = JSON.parse(html.slice(ei, end));
  const continuations =
    ytData?.contents?.twoColumnWatchNextResults?.conversationBar
      ?.liveChatRenderer?.continuations || [];

  const continuation =
    continuations[0]?.reloadContinuationData?.continuation ||
    continuations[0]?.invalidationContinuationData?.continuation ||
    continuations[0]?.timedContinuationData?.continuation;

  if (!continuation) return [];

  const chatRes = await fetch(
    `https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${internalKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20240201.00.00" } },
        continuation,
      }),
    }
  );

  const chatData = await chatRes.json();
  const actions = chatData?.continuationContents?.liveChatContinuation?.actions || [];

  const messages = [];
  for (const action of actions) {
    const r = action?.addChatItemAction?.item?.liveChatTextMessageRenderer;
    if (!r) continue;
    const youtube_id = r.id || null;
    const author = r.authorName?.simpleText?.trim() || "مجهول";
    const message = (r.message?.runs || []).map((x) => x.text || "").join("").trim();
    if (message) messages.push({ youtube_id, author, message });
  }

  return messages;
}

// ── الدالة الرئيسية ──
exports.handler = async function (event, context) {
  try {
    // 1. جلب تعليقات يوتيوب الجديدة
    const newMessages = await fetchYouTubeChat();

    // 2. حفظ كل تعليق جديد في Supabase
    for (const msg of newMessages) {
      await saveComment(msg.youtube_id, msg.author, msg.message);
    }

    // 3. جلب كل التعليقات المحفوظة (حتى 50,000)
    const stored = await fetchStoredComments();

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({
        messages: stored,
        new_count: newMessages.length,
        total: stored.length,
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [], error: err.message }),
    };
  }
};
