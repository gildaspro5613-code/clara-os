import {Socket} from 'node:net';
let attempts=0;
const originalConnect=Socket.prototype.connect;
const deny=()=>{attempts++;process.exitCode=1;throw Error('OFFLINE_NETWORK_REFUSED');};
globalThis.fetch=async()=>deny();
Socket.prototype.connect=function(...args){const first=Array.isArray(args[0])?args[0][0]:args[0];if(typeof first==='string'&&first.startsWith('/tmp/tsx-')||first&&typeof first.path==='string'&&first.path.startsWith('/tmp/tsx-'))return originalConnect.apply(this,args);return deny();};
process.on('exit',()=>process.stderr.write(JSON.stringify({networkAttempts:attempts})+'\n'));
