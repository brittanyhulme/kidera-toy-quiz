<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Kidera Toy Quiz</title>
    <style>
      html, body { margin: 0; padding: 0; background: transparent; }
      #root { width: 100%; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./src/main.jsx"></script>
  </body>
</html>

## Quiz health and model settings

- Health check: /api/health returns ok:true when Claude and Mailchimp are working. UptimeRobot watches it.
- Claude model: set by ANTHROPIC_MODEL in Vercel (Settings, Environment Variables). Currently claude-opus-5-5. If Anthropic retires it, change the value and redeploy.
- Backups: if the main model fails, api/personalise.js tries claude-sonnet-5 then claude-sonnet-4-6, then falls back to the library notes.
