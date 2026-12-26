import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { backends, dispatch, nodeRequest } from './cloud-router.mjs';
import { getPool } from './db.mjs';

const zones = ['ap-south-1a','ap-south-1b'];
const fixture = [{id:'pen',price:12},{id:'notebook',price:8}];
const ms = since => Number((performance.now()-since).toFixed(2));
const spanId = () => randomBytes(8).toString('hex');

async function read(node, traceId, id) {
  const reply = await nodeRequest(node, '/api/products', 'GET', '', {traceparent:'00-'+traceId+'-'+id+'-01'}, 1500);
  if (reply.statusCode !== 200) throw new Error('Catalog unavailable');
  return JSON.parse(Buffer.from(reply.body,'base64').toString()).products;
}

async function countProducts() {
  const result = await getPool().query('SELECT count(*)::int AS total FROM products');
  return result.rows[0].total;
}

export async function experiment(input, deps = {}) {
  const {action,mode,zone,traceId,fault} = input;
  if (action !== 'trace' || !['live','demo'].includes(mode) || !zones.includes(zone)
    || typeof fault !== 'boolean' ||
    typeof traceId !== 'string' || !/^[0-9a-f]{32}$/.test(traceId)) throw new Error('Invalid experiment');
  const live = mode === 'live';
  const nodes = (live ? deps.nodes ?? backends() : zones.map(zone => ({zone}))).slice()
    .sort((a,b) => Number(b.zone === zone)-Number(a.zone === zone));
  if (nodes.length !== 2) throw new Error('Missing nodes');
  const wait = deps.wait ?? sleep;
  const start = performance.now();
  const catalog = async (node,id) => {
    if (live) return (deps.read ?? read)(node, traceId, id);
    await wait(35);
    return fixture;
  };
  const evidence = await trace(nodes, catalog, start, fault, live, deps.count ?? countProducts, wait);
  const result = {action,mode,zone,traceId,fault,routerMs:ms(start),...evidence};
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) console.log(JSON.stringify({event:'lab_router',...result}));
  return result;
}

async function trace(nodes, catalog, start, fault, live, count, wait) {
  const spans = [];
  let total;
  const send = async node => {
    const id = spanId(), began = performance.now();
    const injected = fault && node === nodes[0];
    const span = {id, name:node.zone, offset:ms(start), injected, ok:false};
    try {
      if (injected) {
        await wait(120);
        throw new Error('Isolated timeout');
      }
      const products = await catalog(node,id);
      if (!Array.isArray(products) || !products.length) throw new Error('Invalid catalog');
      total = products.length;
      span.ok = true;
      return {statusCode:200};
    } finally {
      spans.push({...span,ms:ms(began)});
    }
  };
  const served = await dispatch(nodes,'/api/products','GET','',{},true,1500,send,new Map());
  // The direct query is a separate validation read. EC2's internal SQL timing is opaque.
  const began = performance.now(), offset = ms(start);
  let rows = null;
  try { rows = live ? await count() : (await wait(18), fixture.length); }
  catch { /* Return partial evidence even when the direct SQL probe fails. */ }
  spans.push({id:spanId(),name:'Catalog count',offset,ms:ms(began),ok:rows !== null,injected:false});
  return {spans,servedBy:served.zone,products:total ?? null,rows,passed:!!served.zone && rows === total};
}
