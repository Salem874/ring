---
'homebridge-ring': patch
---

Thermostat and temperature sensor readings are kept inside the range HomeKit allows, and a missing temperature sensor reading keeps the last value, so HAP no longer warns about illegal values.
