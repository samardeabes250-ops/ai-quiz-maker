const MODEL = 'gemini-3.5-flash-lite';
const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST for quiz generation.' });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'Set GEMINI_API_KEY in Vercel Project Settings, then redeploy.' });

  const body = req.body || {};
  const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 100) : '';
  const counts = body.counts || {};
  const mc = Number(counts.mc), written = Number(counts.written), total = Number(counts.total);
  const difficulty = String(body.diff || '').toLowerCase();
  if (!topic) return res.status(400).json({ error: 'Enter a quiz topic.' });
  if (!Number.isInteger(total) || total < 2 || total > 50 || !Number.isInteger(mc) || !Number.isInteger(written) || mc < 0 || written < 0 || mc + written !== total) {
    return res.status(400).json({ error: 'Question amounts are invalid; their sum must be from 2 to 50.' });
  }
  if (!['easy', 'medium', 'hard', 'extreme hard'].includes(difficulty)) return res.status(400).json({ error: 'Choose a valid difficulty.' });

  const prompt = `Create a ${difficulty} family-friendly quiz about "${topic}" with exactly ${mc} multiple-choice questions and exactly ${written} written-answer questions. Total exactly ${total}. Return ONLY JSON: {"title":"short title","questions":[{"type":"mc","q":"question","options":["a","b","c","d"],"answer":0},{"type":"written","q":"question","answerText":"short expected answer"}]}. Multiple-choice answer is a 0-based index. Written answerText must be concise and unambiguous. Vary correct option positions.`;
  let lastStatus = 502, lastMessage = 'Gemini could not generate the quiz.';

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const upstream = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } })
      });
      if (!upstream.ok) {
        const detail = await upstream.json().catch(() => ({}));
        lastStatus = upstream.status;
        lastMessage = detail.error?.message || `Gemini API error ${upstream.status}.`;
        if (upstream.status === 401 || upstream.status === 403 || upstream.status !== 503 || attempt === 2) break;
        await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
        continue;
      }
      const data = await upstream.json();
      const text = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('').replace(/```json|```/g, '').trim();
      const quiz = JSON.parse(text);
      const questions = (quiz.questions || []).filter(q => {
        if (!q.q) return false;
        if (q.type === 'written') return typeof q.answerText === 'string' && q.answerText.trim();
        return q.type === 'mc' && Array.isArray(q.options) && q.options.length === 4 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 4;
      });
      if (questions.length !== total || questions.filter(q => q.type === 'mc').length !== mc || questions.filter(q => q.type === 'written').length !== written) {
        return res.status(502).json({ error: 'The AI returned the wrong question types or amounts. Try again.' });
      }
      return res.status(200).json({ title: quiz.title || topic, questions });
    } catch (error) {
      lastStatus = 502;
      lastMessage = 'Could not reach Gemini. Check your deployment and try again.';
      break;
    }
  }

  if (lastStatus === 401 || lastStatus === 403) lastMessage = 'Vercel reached Google, but Google rejected GEMINI_API_KEY. Replace it in Vercel Project Settings and redeploy.';
  else if (lastStatus === 503) lastMessage = 'Google Gemini is temporarily overloaded. Try again in a minute.';
  return res.status(lastStatus).json({ error: lastMessage });
}
