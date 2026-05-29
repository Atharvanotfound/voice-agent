require("dotenv").config();
console.log("GROQ KEY:", process.env.GROQ_API_KEY ? "✅ Loaded" : "❌ Missing");
console.log("ELEVENLABS KEY:", process.env.ELEVENLABS_API_KEY ? "✅ Loaded" : "❌ Missing");

const express = require("express");
const axios = require("axios");
const fs = require("fs");
const Groq = require("groq-sdk");

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

// ─── CORS for dashboard ─────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type");
  next();
});

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

// ─── Agent names & ElevenLabs voice IDs ────────────────────────────────────
const AGENTS = {
  en: { name: "Shreya",     voiceId: "oO7sLA3dWfQXsKeSAjpA" },
  hi: { name: "Rajiv",    voiceId: "zT03pEAEi0VHKciJODfn" },
  mr: { name: "Vinayak", voiceId: "rXW8MF4nX2gHMvBmCDnr" },
  ta: { name: "Srivi",   voiceId: "s3I1dCXC0u6BYPeTyp1u" },
};

// ─── Fillers per language ───────────────────────────────────────────────────
const FILLERS = {
  en: ["One second...", "Sure...", "Got it...", "Alright...", "Okay..."],
  hi: ["Ek second...", "Haan ji...", "Achha...", "Ji bilkul...", "Theek hai..."],
  mr: ["Ek second...", "Hoy...", "Achha...", "Theek ahe..."],
  ta: ["Oru nimisham...", "Sari...", "Purinjuchu...", "Okay..."],
};

// ─── In-memory stores ───────────────────────────────────────────────────────
const sessions = new Map();
const audioStore = new Map();
const callLog = [];

// ─── Generate ElevenLabs audio ──────────────────────────────────────────────
async function generateAudio(text, lang = "en") {
  const voiceId = AGENTS[lang]?.voiceId || AGENTS.en.voiceId;
  const elevenResponse = await axios.post(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
    {
      text,
      model_id: "eleven_multilingual_v2",
      voice_settings: { stability: 0.5, similarity_boost: 0.75 },
    },
    {
      headers: {
        "xi-api-key": process.env.ELEVENLABS_API_KEY,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      responseType: "arraybuffer",
    }
  );
  const audioId = Date.now();
  audioStore.set(audioId, Buffer.from(elevenResponse.data));
  setTimeout(() => audioStore.delete(audioId), 300000);
  return audioId;
}

// ─── Groq Whisper STT ───────────────────────────────────────────────────────
async function transcribeAudio(audioBuffer, lang = "en") {
  const tempFile = `temp_${Date.now()}.wav`;
  fs.writeFileSync(tempFile, audioBuffer);
  try {
    const transcription = await groq.audio.transcriptions.create({
      file: fs.createReadStream(tempFile),
      model: "whisper-large-v3",
      language: lang === "ta" ? "ta" : lang === "hi" || lang === "mr" ? "hi" : "en",
      response_format: "verbose_json",
    });
    return transcription.text || "";
  } finally {
    if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
  }
}

// ─── ROUTE 1: Incoming call → IVR language selection ───────────────────────
app.post("/voice", (req, res) => {
  const callSid = req.body.CallSid;
  console.log(`\n📞 Incoming call | SID: ${callSid} | From: ${req.body.From}`);
  sessions.set(callSid, { history: [], language: "en", from: req.body.From });

  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather action="/select-language" method="POST" numDigits="1" timeout="10">
    <Say voice="Polly.Aditi" language="hi-IN">
      Namaste! Welcome to AI customer support.
      Press 1 for English.
      2 dabayein Hindi ke liye.
      Marathi sathi 3 press karein.
      Tamil ke liye 4 press karein.
    </Say>
  </Gather>
  <Say voice="Polly.Aditi" language="hi-IN">
    Koi input nahi mili. Please dobara call karein.
  </Say>
</Response>`;

  res.type("text/xml").send(twiml);
});

// ─── ROUTE 2: Language selected → immediate response + redirect ─────────────
app.post("/select-language", (req, res) => {
  const callSid = req.body.CallSid;
  const digit = req.body.Digits;

  const langMap = { "1": "en", "2": "hi", "3": "mr", "4": "ta" };
  const lang = langMap[digit] || "en";
  const agentName = AGENTS[lang]?.name || "Rohan";

  const session = sessions.get(callSid) || { history: [], language: "en", from: "Unknown" };
  session.language = lang;
  sessions.set(callSid, session);

  console.log(`\n🌐 Language selected: ${lang} (pressed ${digit}) | Agent: ${agentName}`);

  // Respond immediately to avoid Twilio timeout
  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi" language="hi-IN">Please wait...</Say>
  <Redirect method="POST">/play-greeting?callSid=${callSid}&amp;lang=${lang}</Redirect>
</Response>`;
  res.type("text/xml").send(twiml);
});

// ─── ROUTE 3: Generate and play ElevenLabs greeting ────────────────────────
app.post("/play-greeting", async (req, res) => {
  const { callSid, lang } = req.query;
  const agentName = AGENTS[lang]?.name || "Rohan";

  const greetings = {
    en: `Hello! I'm ${agentName}, your customer support agent. How can I help you today?`,
    hi: `Haan ji, namaste! Main ${agentName} hoon, aapka customer support agent. Bataiye, main aapki kya madad kar sakta hoon?`,
    mr: `Namaskar! Mi ${agentName} ahe, tumcha customer support agent. Sanga, mi tumchi kashi madad karu shakto?`,
    ta: `Vanakkam! Naan ${agentName}. Sollunga, epadi udava mudiyum?`,
  };

  try {
    console.log(`🔊 Generating greeting for ${lang}...`);
    
    // Tamil voice is slow — use Polly for greeting only
    if (lang === "ta") {
      const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi" language="hi-IN">${greetings[lang]}</Say>
  <Pause length="1"/>
  <Record
    action="/handle-recording"
    method="POST"
    maxLength="15"
    timeout="5"
    playBeep="false"
    transcribe="false"
  />
</Response>`;
      return res.type("text/xml").send(twiml);
    }
    
    const audioId = await generateAudio(greetings[lang], lang);
    const audioUrl = `${process.env.PUBLIC_URL}/audio/${audioId}`;
    console.log(`✅ Greeting ready | URL: ${audioUrl}`);

    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Play>${audioUrl}</Play>
  <Pause length="1"/>
  <Record
    action="/handle-recording"
    method="POST"
    maxLength="15"
    timeout="5"
    playBeep="false"
    transcribe="false"
  />
</Response>`;
    res.type("text/xml").send(twiml);

  } catch (err) {
    console.error("❌ Greeting failed:", err.message);
    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi" language="hi-IN">${greetings[lang]}</Say>
  <Pause length="1"/>
  <Record
    action="/handle-recording"
    method="POST"
    maxLength="15"
    timeout="5"
    playBeep="false"
    transcribe="false"
  />
</Response>`;
    res.type("text/xml").send(twiml);
  }
});

// ─── ROUTE 4: Recording done → smart filler → redirect ─────────────────────
app.post("/handle-recording", (req, res) => {
  const callSid = req.body.CallSid;
  const recordingUrl = req.body.RecordingUrl;

  console.log(`\n🎤 Recording received for ${callSid}`);
  console.log(`   URL: ${recordingUrl}`);

  const session = sessions.get(callSid) || { history: [], language: "en" };
  const fillerList = FILLERS[session.language] || FILLERS.en;
  const filler = fillerList[Math.floor(Math.random() * fillerList.length)];

  const fillerTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi" language="hi-IN">${filler}</Say>
  <Redirect method="POST">/ai-response?callSid=${callSid}&amp;recordingUrl=${encodeURIComponent(recordingUrl)}</Redirect>
</Response>`;

  res.type("text/xml").send(fillerTwiml);
});

// ─── ROUTE 5: STT + Groq + ElevenLabs → respond ────────────────────────────
app.post("/ai-response", async (req, res) => {
  const { callSid, recordingUrl } = req.query;
  const session = sessions.get(callSid) || { history: [], language: "en" };
  const lang = session.language;
  const agentName = AGENTS[lang]?.name || "Rohan";

  let transcript = "";
  let aiReply = "";

  try {
    // STEP A: Download audio
    console.log(`\n🧠 Downloading audio from Twilio...`);
    const audioResponse = await axios.get(recordingUrl, {
      auth: {
        username: process.env.TWILIO_ACCOUNT_SID,
        password: process.env.TWILIO_AUTH_TOKEN,
      },
      responseType: "arraybuffer",
    });
    console.log(`✅ Audio downloaded, size: ${audioResponse.data.byteLength} bytes`);

    // STEP B: Groq Whisper STT
    transcript = await transcribeAudio(Buffer.from(audioResponse.data), lang);
    console.log(`\n📝 Transcript: "${transcript}"`);
    if (!transcript.trim()) throw new Error("Empty transcript");

    // STEP C: Groq LLM reply
    session.history.push({ role: "user", content: transcript });

    const systemPrompts = {
      en: `You are ${agentName}, a friendly professional Indian female customer support agent.
- Reply in ENGLISH ONLY — clean, professional, warm
- MAX 2 sentences only — this is a phone call, be brief
- Be empathetic and helpful
- Never mention you are an AI unless asked
- Use natural phrases like "Sure!", "Absolutely!", "Don't worry!"`,

      hi: `You are ${agentName}, ek friendly professional Indian male customer support agent.
- Hinglish mein reply karo — Hindi + English naturally mix karo
- SIRF 1-2 sentences — phone call hai, chhota rakho
- Warm aur helpful raho
- Use karo: "haan ji", "bilkul", "don't worry", "theek hai", "dekh leta hoon"
- AI ho yeh mat batao jab tak seedha na pucha jaye
- MALE ho — male grammar: karunga, dekhunga, hoon
- STRICTLY FORBIDDEN words: saala, yaar, bhai, abe, oye, arrey, sala, bc, mc — never use these
- Always maintain professional customer support tone`,

      mr: `You are ${agentName}, ek friendly Indian male customer support agent who speaks Marathi.
- Reply in Marathi — naturally mix Hindi and English words
- MAX 2 sentences only — phone call ahe, chhota rakho
- Warm aur helpful sound karo
- Natural expressions: "hoy", "nakki", "theek ahe", "don't worry", "mi baghto"
- MALE ahat — male grammar use kara`,

      ta: `You are ${agentName}, a friendly Indian female customer support agent who speaks Tamil.
- Reply in Tamil ONLY — natural, warm, conversational
- MAX 2 sentences only — this is a phone call, be brief
- Mix in English words naturally (order, delivery, status)
- Be empathetic and helpful
- Never mention you are an AI unless asked`,
    };

    const groqResponse = await groq.chat.completions.create({
      model: "llama-3.1-8b-instant",
      max_tokens: 100,
      messages: [
        { role: "system", content: systemPrompts[lang] || systemPrompts.en },
        ...session.history.map(m => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: m.content,
        })),
      ],
    });

    aiReply = groqResponse.choices[0].message.content.trim();
    session.history.push({ role: "assistant", content: aiReply });
    sessions.set(callSid, session);

    console.log(`\n🤖 ${agentName} reply [${lang}]: "${aiReply}"`);

    // STEP D: ElevenLabs TTS
    console.log(`\n🔊 Generating ElevenLabs audio...`);
    const audioId = await generateAudio(aiReply, lang);
    console.log(`✅ ElevenLabs audio ready | ID: ${audioId}`);

    const audioUrl = `${process.env.PUBLIC_URL}/audio/${audioId}`;
    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Play>${audioUrl}</Play>
  <Pause length="1"/>
  <Record
    action="/handle-recording"
    method="POST"
    maxLength="15"
    timeout="5"
    playBeep="false"
    transcribe="false"
  />
</Response>`;

    res.type("text/xml").send(twiml);
    return;

  } catch (err) {
    console.error(`\n❌ Error: ${err.message}`);
    const fallbacks = {
      en: "Sorry, I didn't catch that. Could you please repeat?",
      hi: "Maafi chahta hoon, dobara bolein please?",
      mr: "Maaf kara, punha sanga please?",
      ta: "Mannikavum, meedundum sollunga please?",
    };
    aiReply = fallbacks[lang] || fallbacks.en;
  }

  // Fallback: Polly
  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi" language="hi-IN">${escapeXml(aiReply)}</Say>
  <Pause length="1"/>
  <Record
    action="/handle-recording"
    method="POST"
    maxLength="15"
    timeout="5"
    playBeep="false"
    transcribe="false"
  />
</Response>`;

  res.type("text/xml").send(twiml);
});

// ─── ROUTE: Serve ElevenLabs audio ─────────────────────────────────────────
app.get("/audio/:id", (req, res) => {
  const audio = audioStore.get(parseInt(req.params.id));
  if (!audio) return res.sendStatus(404);
  res.set("Content-Type", "audio/mpeg");
  res.send(audio);
});

// ─── ROUTE: Call ended → cleanup + log ─────────────────────────────────────
app.post("/call-status", (req, res) => {
  const callSid = req.body.CallSid;
  const status = req.body.CallStatus;
  console.log(`\n📴 Call ${callSid} ended | Status: ${status}`);
  if (sessions.has(callSid)) {
    const s = sessions.get(callSid);
    console.log(`   Turns: ${Math.floor(s.history.length / 2)}`);
    callLog.unshift({
      callSid,
      status,
      language: s.language,
      agent: AGENTS[s.language]?.name || "Rohan",
      turns: Math.floor(s.history.length / 2),
      history: s.history,
      from: s.from || "Unknown",
      endedAt: new Date().toISOString(),
    });
    if (callLog.length > 50) callLog.pop();
    sessions.delete(callSid);
  }
  res.sendStatus(200);
});

// ─── API: Recent calls ──────────────────────────────────────────────────────
app.get("/api/calls", (req, res) => {
  res.json(callLog);
});

// ─── API: Active calls ──────────────────────────────────────────────────────
app.get("/api/active-calls", (req, res) => {
  const active = [];
  sessions.forEach((session, callSid) => {
    active.push({
      callSid,
      language: session.language,
      agent: AGENTS[session.language]?.name || "Rohan",
      turns: Math.floor(session.history.length / 2),
      history: session.history,
      from: session.from || "Unknown",
    });
  });
  res.json(active);
});

// ─── Health check ───────────────────────────────────────────────────────────
app.get("/", (req, res) => {
  res.json({ status: "✅ Running", phase: 3, activeCalls: sessions.size });
});

function escapeXml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀 Adaptive AI Voice Agent | Port ${PORT}`);
  console.log(`   Agents: Sia (EN) | Raju (HI) | Vinayak (MR) | Srivi (TA)`);
  console.log(`   POST /voice`);
  console.log(`   POST /select-language`);
  console.log(`   POST /play-greeting`);
  console.log(`   POST /handle-recording`);
  console.log(`   POST /ai-response`);
  console.log(`   POST /call-status`);
  console.log(`   GET  /audio/:id`);
  console.log(`   GET  /api/calls`);
  console.log(`   GET  /api/active-calls`);
});