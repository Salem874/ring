---
'homebridge-ring': patch
---

Mark `nightModeBypassFor` as optional in the config type (it always was in practice), and stop the startup retry cleanly if Homebridge shuts down while it is waiting.
