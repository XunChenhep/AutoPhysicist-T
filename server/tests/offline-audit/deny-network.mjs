/** Only imported by the offline audit CLI: accidental network use is a hard failure. */
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import dgram from "node:dgram";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";

const denied = () => { throw new Error("Network access is disabled in the offline audit CLI."); };
globalThis.fetch = denied;
net.connect = denied;
net.createConnection = denied;
net.Socket.prototype.connect = denied;
tls.connect = denied;
http.request = denied;
http.get = denied;
https.request = denied;
https.get = denied;
http2.connect = denied;
dgram.createSocket = denied;
dns.lookup = denied;
dns.resolve = denied;
dns.promises.lookup = denied;
dns.promises.resolve = denied;
syncBuiltinESMExports();
