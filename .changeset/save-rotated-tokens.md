---
'homebridge-ring': patch
---

Save rotated refresh tokens as soon as they appear (not only after device discovery succeeds), and log instead of crashing when config.json cannot be written. Warn when the previous token cannot be found in config.json.
