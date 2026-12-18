# Gateway architecture

BLE is short-range. **A BLE-only machine can be controlled remotely only through a gateway** within radio range: a small always-on bridge such as a Raspberry Pi, ESP32 or vendor hub.

```
[BLE scent machine] ⇄ BLE (manufacturer protocol) ⇄ [Gateway] ⇄ MQTT SPP/1 (TLS in production) ⇄ [Broker] ⇄ [API]
```

- The gateway authenticates with its own MQTT credentials. Its ACL includes its children's serials.
- When the gateway's availability goes `offline` (Last Will), the API marks every child device `OFFLINE` and queues their commands. They are delivered when the gateway returns, or time out (`EXPIRED_IN_QUEUE`).
- Without a gateway, the API rejects commands to BLE devices with `REQUIRES_LOCAL_CONNECTION`.
- Gateway requirements: a BLE 4.2+ radio, network connectivity, persistent storage for credentials, time sync (NTP), and an implementation of the target manufacturer's verified BLE protocol plus SPP/1 upstream.
- Status: a **simulated** gateway (`SIM-GATEWAY`) is implemented and tested. No physical gateway is available on this PC.
