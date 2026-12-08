---
'homebridge-ring': patch
---

The camera siren switch now holds a requested value for a few seconds so a status poll cannot flip it back mid-command, and shows Ring's real state straight away if the command fails.
