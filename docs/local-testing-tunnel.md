# Local testing with a tunnel (no Vercel)

Exotel only needs a public **https** address it can reach. A Cloudflare quick tunnel gives the app on this PC one, so Exotel can be tested without deploying. Use it for testing only, because the PC has to stay on.

## Start

```bash
# once: winget install --id Cloudflare.cloudflared -e
"/c/Program Files (x86)/cloudflared/cloudflared.exe" tunnel --no-autoupdate --url http://localhost:3000
#   -> prints https://<random-words>.trycloudflare.com
```

1. Put that address in `.env` as `APP_BASE_URL`, and set `TELEPHONY_PROVIDER=exotel`.
2. `.env` also needs `TELEPHONY_WEBHOOK_SECRET` and `CRON_SECRET`: long random strings, e.g. `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. Write them straight into `.env` and never paste them in chat.
3. Run the **production** build. Dev mode compiles each route on its first request and can miss Exotel's 5-second limit:
   ```bash
   npm run build && npm start
   ```
4. Check: `https://<tunnel>/login` opens, and `https://<tunnel>/api/exotel/flow/start?token=wrong` answers **401**.
   Don't call the flow URLs with the real token by hand. That creates a real call row in the shared database. If it happens, mark that row `is_simulated = true`, close it (`ended_at`, session `ended`) and say so.
5. Build the Exotel flow ([exotel-integration.md](exotel-integration.md) §2) with `<APP>` = the tunnel address and `<T>` = `TELEPHONY_WEBHOOK_SECRET`. Generate the list of URLs into a private file rather than printing it, because every URL contains the secret.

## Limits

| | |
|---|---|
| The address changes on every tunnel restart | Update `APP_BASE_URL`, restart the app, and update **every** URL in the Exotel flow. A fixed address needs a named Cloudflare tunnel (free account + a domain) |
| The PC must stay on, with the app and tunnel running | Otherwise Exotel's requests fail. Give every applet an error path that rings the CRM desk directly |
| Scheduled jobs don't run | WhatsApp reminders, recording copies and closing abandoned calls run from Vercel cron / pg_cron. Trigger them by hand with `curl -H "Authorization: Bearer <CRON_SECRET>" <APP>/api/cron/maintenance` |
| Background processes can be stopped | Claude Code stops background processes when the PC is low on memory. Start Claude Code with `CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1` to prevent that, or run the app and tunnel in your own terminal windows |

The data is the real shared database (`.env` Supabase keys), so test calls appear in Call History like real ones.
