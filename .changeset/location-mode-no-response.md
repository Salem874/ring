---
'homebridge-ring': patch
---

Location mode switches answer a Home app request straight away with a communication error when Ring has not reported a mode yet, instead of waiting forever.
