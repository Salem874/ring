---
'homebridge-ring': patch
---

A value update that throws no longer risks crashing Homebridge or freezing that setting; one line is logged, the last value stays, and later updates still apply. A failing value source is logged and retried after 30 seconds.
