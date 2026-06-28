# claude-spec-forge-app

> AI-powered interview tool that generates production-grade spec files (`CLAUDE.md`, `SPEC.md`, `DEV-CHECKLIST.md`, `README.md`) for Claude Code to build entire projects autonomously.

## How it works

1. SpecForge interviews you across 5 phases (Discovery → Architecture → Stack → Sessions → Generate)
2. After ~10 exchanges it generates all 4 spec files in one shot
3. Download them into your project root — Claude Code auto-loads `CLAUDE.md` every session

## Local dev

```bash
npm install
cp .env.example .env.local
# Add your ANTHROPIC_API_KEY to .env.local

# Run Vite dev server + API proxy together
npx vercel dev
```

Or run separately:
```bash
npm run dev   # Vite on :5173, proxies /api → :3001
```

## Deploy to Vercel

1. Push to GitHub
2. Import repo on vercel.com
3. Add `ANTHROPIC_API_KEY` in Settings → Environment Variables
4. Deploy

Every `git push` auto-deploys. No config needed.

## Stack

- React 18 + Vite
- Vercel serverless function (`/api/chat.js`) as API proxy
- Anthropic Claude Sonnet 4.6
- localStorage for session persistence across refreshes
