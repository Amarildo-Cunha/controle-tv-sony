const http=require('http');const reg=new Set();let pin=process.argv[2];
http.createServer((q,s)=>{let d='';q.on('data',c=>d+=c).on('end',()=>{const id=q.headers['x-cers-device-id'];const e=(c,t='')=>{s.writeHead(c);s.end(t)};
const u=new URL(q.url,'http://x');
if(u.pathname=='/cers/Ircc.xml')return e(200,`<root xmlns:av="a"><device><modelName>KDL-40HX755</modelName><serviceList><service><serviceType>urn:schemas-sony-com:service:IRCC:1</serviceType><controlURL>/sony/IRCC</controlURL></service></serviceList><av:X_CERS_ActionList_URL>http://10.0.2.2/cers/al</av:X_CERS_ActionList_URL></device></root>`);
if(u.pathname=='/cers/al')return e(200,`<actionList><action name="register" mode="${pin?3:1}" url="http://10.0.2.2/cers/api/register"/><action name="getRemoteCommandList" url="http://10.0.2.2/cers/api/g"/></actionList>`);
if(u.pathname=='/cers/api/register'){if(pin&&q.headers.authorization!='Basic '+Buffer.from(':'+pin).toString('base64'))return e(401);if(u.searchParams.get('deviceId')!=id)return e(400);reg.add(id);return e(200)}
if(!reg.has(id))return e(403);
if(u.pathname=='/cers/api/g')return e(200,'<l><command name="Confirm" type="ircc" value="AAAAAQAAAAEAAABlAw=="/><command name="VolumeUp" type="ircc" value="AAAAAQAAAAEAAAASAw=="/><command name="Netflix" type="url" value="http://e"/></l>');
if(u.pathname=='/sony/IRCC'){console.log('IRCC',d.match(/IRCCCode>([^<]+)/)[1]);return e(200,'<ok/>')}e(404)})}).listen(80);
