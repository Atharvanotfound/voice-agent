# 🎯 AI Voice Agent — Phase 1 Setup Guide

## What This Does
Twilio calls your number → your server answers → plays a greeting in Hindi + English

---

## Step 1 — Install Dependencies
```bash
cd voice-agent
npm install
```

---

## Step 2 — Setup Environment
```bash
cp .env.example .env
# Fill in your Twilio credentials (see Step 4)
```

---

## Step 3 — Expose Local Server with ngrok
Twilio needs a public URL to reach your localhost.

```bash
# Install ngrok: https://ngrok.com/download
ngrok http 3000
```

You'll get a URL like:
```
https://abc123.ngrok.io  ← copy this
```

---

## Step 4 — Get Twilio Credentials
1. Go to https://console.twilio.com
2. Copy **Account SID** and **Auth Token** → paste in `.env`
3. Buy a phone number (or use trial number)
4. Go to your number → **Voice Configuration**
5. Set **Webhook URL** to:
   ```
   https://abc123.ngrok.io/voice
   ```
   Method: **HTTP POST**

---

## Step 5 — Start the Server
```bash
npm run dev   # with auto-reload
# or
npm start
```

---

## Step 6 — Test It!
Call your Twilio number from your phone.
You should hear the Hindi + English greeting.

---

## Troubleshooting
| Problem | Fix |
|---------|-----|
| No audio | Check ngrok is running, URL is correct in Twilio |
| 11200 error | Your server returned invalid TwiML |
| Silence on call | Try changing voice to `Polly.Joanna` temporarily |
| ngrok expired | Free ngrok URLs change every restart — update Twilio webhook |

---

## What's Next (Phase 2)
- Record caller's speech using `<Record>`
- Send audio to fal.ai Whisper → get text
- Send text to Claude → get AI reply
