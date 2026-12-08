---
'homebridge-ring': patch
---

If one device fails to set up, log it and carry on with the rest instead of stopping the whole plugin; a cached tile is kept and a new broken device is not added
