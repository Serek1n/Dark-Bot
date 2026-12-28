# services

Logic that more than one entry point needs — a slash command and a panel page, or the panel and the bot's scheduler.
A service receives the values and clients it needs from the caller. Commands (`bot/commands`) and panel routes
(`web/routes`) read the input, check rights, call a service and send the response.

- `levels.js` — change a member's level by hand (`/level`, «Изменить уровень участника»).
- `panelMessages.js` — replace or edit a control panel for rooms and webhooks through the supplied Discord REST client.
