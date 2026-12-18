// Minimal anonymous MQTT broker for package-level tests (NOT for development use).
import { createServer } from 'net';
import { Aedes } from 'aedes';
const port = Number(process.argv[2] ?? 18900);
const aedes = await Aedes.createBroker();
createServer(aedes.handle).listen(port, () => console.log(`test-broker listening ${port}`));
process.on('SIGTERM', () => aedes.close(() => process.exit(0)));
