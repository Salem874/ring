---
'ring-client-api': patch
'homebridge-ring': patch
---

Give a clear error when the saved Ring refresh token is corrupted, and log one plain instruction (generate a new token and restart) when Ring rejects the saved token.
