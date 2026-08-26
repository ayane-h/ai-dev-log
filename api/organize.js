const MAX_MEMO_LENGTH = 4000;
const MAX_TOPIC_LENGTH = 200;
const MAX_BODY_BYTES = 20000; // 20KB
const ALLOWED_PHASES = ['調査', '要件定義', '設計', '技術選定', '実装', 'テスト', 'レビュー', '改善', '振り返り'];
const ALLOWED_AI_TOOLS = ['Claude', 'ChatGPT', 'Gemini', 'その他'];

// 簡易レート制限用ストア。サーバーレス関数のインスタンスが生きている間だけ有効
// (コールドスタートやリージョン分散でリセットされるため、完全な防御ではない点に注意)
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1時間
const RATE_LIMIT_MAX_PER_IP = 30; // 1時間あたりのIPごとの上限
const rateLimitStore = globalThis.__aiLogRateLimit || (globalThis.__aiLogRateLimit = new Map());

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateLimitStore.get(ip);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimitStore.set(ip, { windowStart: now, count: 1 });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_PER_IP) return false;
  entry.count += 1;
  return true;
}

export default async function handler(req, res) {
  // 応答をキャッシュさせない(入力内容がキャッシュに残らないように)
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POSTのみ対応しています' });
    return;
  }

  // 合言葉チェック(APP_ACCESS_KEYを設定した場合のみ有効。第三者による無制限利用を防ぐ簡易ゲート)
  const appKey = process.env.APP_ACCESS_KEY;
  if (appKey) {
    const provided = req.headers['x-app-key'];
    if (provided !== appKey) {
      res.status(401).json({ error: '合言葉が違います' });
      return;
    }
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'リクエストが多すぎます。しばらく待ってから試してください。' });
    return;
  }

  // リクエストサイズの検証
  let bodyBytes = 0;
  try {
    bodyBytes = Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8');
  } catch (e) {
    bodyBytes = 0;
  }
  if (bodyBytes > MAX_BODY_BYTES) {
    res.status(413).json({ error: 'リクエストが大きすぎます' });
    return;
  }

  const { phase, topic, aiTool, memo } = req.body || {};

  if (!memo || typeof memo !== 'string' || !memo.trim()) {
    res.status(400).json({ error: '作業メモが空です' });
    return;
  }
  if (memo.length > MAX_MEMO_LENGTH) {
    res.status(400).json({ error: `作業メモは${MAX_MEMO_LENGTH}文字以内にしてください(現在${memo.length}文字)` });
    return;
  }
  if (topic && typeof topic === 'string' && topic.length > MAX_TOPIC_LENGTH) {
    res.status(400).json({ error: `トピックは${MAX_TOPIC_LENGTH}文字以内にしてください` });
    return;
  }
  if (phase && !ALLOWED_PHASES.includes(phase)) {
    res.status(400).json({ error: '不正な工程が指定されました' });
    return;
  }
  if (aiTool && !ALLOWED_AI_TOOLS.includes(aiTool)) {
    res.status(400).json({ error: '不正な使用AIが指定されました' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: 'サーバーにGEMINI_API_KEYが設定されていません(Vercelの環境変数を確認してください)' });
    return;
  }
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';

  const system = `あなたは開発者の雑多な作業メモを、以下6項目のJSONに整理するアシスタントです。
メモに書かれていないことは無理に埋めず、読み取れない場合は「(メモからは読み取れず)」と記載してください。事実を勝手に付け足さないでください。
出力は次のキーを持つJSONオブジェクトのみを返してください。前置き、コードフェンス、説明文は一切不要です。
{
  "aiUsage": "AIに何を依頼したか",
  "findings": "AIや調査からわかったこと",
  "verification": "どのように確認・検証したか",
  "judgment": "採用/不採用など自分の判断",
  "effect": "AI活用によって何が良くなったか",
  "learning": "学びや気づき、AIの問題点など"
}`;

  const userMsg = `工程: ${phase || '(未選択)'}
トピック: ${topic || '(未入力)'}
使用AI: ${aiTool || '(未選択)'}

作業メモ:
${memo}`;

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: userMsg }] }],
          generationConfig: {
            maxOutputTokens: 1000,
            responseMimeType: 'application/json'
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      // Geminiからの生のエラー内容(APIキーの手がかりになりうる情報含む)はログのみに残し、
      // クライアントには汎用的な文言だけを返す
      console.error('Gemini API error', response.status, data);
      let message = 'AIの呼び出しに失敗しました';
      let status = 502;
      if (response.status === 401 || response.status === 403) {
        message = 'サーバー側のAPIキー設定に問題があります(管理者に連絡してください)';
        status = 500;
      } else if (response.status === 429) {
        message = '無料枠のレート制限に達しました。しばらく待ってから試してください';
        status = 429;
      } else if (response.status >= 500) {
        message = 'AIサービス側で一時的な問題が発生しています。しばらく待ってから試してください';
        status = 502;
      } else if (response.status === 400) {
        message = '入力内容をAIが処理できませんでした。内容を見直してください';
        status = 400;
      }
      res.status(status).json({ error: message });
      return;
    }

    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const cleaned = text.replace(/```json|```/g, '').trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (parseErr) {
      console.error('Gemini response parse error', text);
      res.status(502).json({ error: 'AIの応答を解釈できませんでした。もう一度お試しください。' });
      return;
    }

    res.status(200).json(parsed);
  } catch (e) {
    console.error('organize handler error', e);
    res.status(500).json({ error: '整理処理に失敗しました。時間をおいて再度お試しください。' });
  }
}
