import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {join,resolve,dirname,basename} from 'node:path'
import {existsSync,lstatSync} from 'node:fs'
import {createServer} from 'vite'
import {root,ordersPage} from './orders.mjs'

const run=promisify(execFile)
const port=43127
const host='127.0.0.1'
const endpoint='/__ui-manager/orders'
const slots=['toolbar','orders-count','revenue','pending','order-table']

async function sampleServer(parent){
  const uri='/'+randomBytes(24).toString('hex')+'/'
  const html=await ordersPage()
  const server=await createServer({
    root:join(root,'target/orders-preview'),configFile:false,publicDir:false,appType:'custom',logLevel:'error',
    server:{port,host,strictPort:true,cors:false,open:false,hmr:false,ws:false,watch:null},
    plugins:[{
      name:'orders-only',
      configureServer(app){
        // This handler never delegates requests to Vite's filesystem middleware.
        app.middlewares.use((req,res)=>{
          if(req.headers.host!==host+':'+port||req.method!=='GET'||req.url!==uri){res.writeHead(404).end();return}
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
            'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"frame-ancestors http://"+parent})
          res.end(html)
        })
      },
    }],
  })
  try{await server.listen()}catch(error){await server.close();throw error}
  return {server,url:'http://'+host+':'+port+uri}
}

function fields(op,payload){
  const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(s)
  const page=['--page','orders-list']
  if(payload.pageId!=='orders-list'&&op!=='review resolve')throw Error('page')
  if(op==='review pull')return ['review','pull',...page]
  if(op==='check')return ['check',...page]
  if(op==='review add'){
    const {slot,message}=payload
    if(typeof message!=='string'||!message.trim()||message.length>320||/[\x00-\x1f]/.test(message))throw Error('note')
    if(slot&&!slots.includes(slot))throw Error('slot')
    return ['review','add',...page,...(slot?['--slot',slot]:[]),'--message',message]
  }
  if(op==='review resolve'&&validId(payload.reviewId)&&validId(payload.revision)){
    if(payload.receipt&&!validId(payload.receipt))throw Error('receipt')
    return ['review','resolve','--id',payload.reviewId,'--rev',payload.revision,...(payload.receipt?['--receipt',payload.receipt]:[])]
  }
  throw Error('Not a supported operation')
}

function stateRoot(){
  const target=resolve(root,'target')
  const state=process.env.UI_MANAGER_REVIEW_FIXTURE?resolve(process.env.UI_MANAGER_REVIEW_FIXTURE):join(target,'orders-review-state')
  if(dirname(state)!==target||!/^orders-review-(?:state|test-[a-zA-Z0-9]{6})$/.test(basename(state)))throw Error('Invalid fixture root')
  for(const dir of [target,state])if(existsSync(dir)&&lstatSync(dir).isSymbolicLink())throw Error('Unexpected link')
  return state
}

async function review(op,payload){
  const args=fields(op,payload)
  const project=join(root,'packages/target-vue3/example')
  const exe=join(root,'target/debug',process.platform==='win32'?'ui-manager.exe':'ui-manager')
  const result=await run(exe,[...args,'--workspace-dir',project,'--json'],{
    cwd:root,windowsHide:true,maxBuffer:200000,timeout:20000,
    env:{...process.env,UI_MANAGER_HOME:stateRoot()},
  })
  return JSON.parse(result.stdout)
}

function attach(app){
  let sample,starting
  app.httpServer?.once('close',async()=>{try{await (sample??await starting)?.server.close()}catch{/* already closed */}})
  app.middlewares.use(async(req,res,next)=>{
    if(req.url!==endpoint)return next()
    const addr=app.httpServer?.address()
    const authority=typeof addr==='object'&&addr?host+':'+addr.port:null
    res.setHeader('Content-Type','application/json')
    res.setHeader('Cache-Control','no-store')
    if(!authority||req.headers.host!==authority||req.method!=='POST'||req.headers.origin!=='http://'+authority||
      req.headers['content-type']!=='application/json'){res.writeHead(403).end('{}');return}
    try{
      let text=''
      req.setEncoding('utf8')
      for await(const part of req){text+=part;if(text.length>2048)throw Error('payload too large')}
      const {op,payload}=JSON.parse(text)
      if(op==='preview'){
        if(!sample){
          starting??=sampleServer(authority)
          try{sample=await starting}catch{res.end('{"available":false,"url":null}');return}
          finally{starting=undefined}
        }
        res.end(JSON.stringify({available:true,url:sample.url}))
      }else{
        res.end(JSON.stringify(await review(op,payload)))
      }
    }catch{res.writeHead(400).end('{"error":"unavailable"}')}
  })
}

export function ordersFixture(){
  return {name:'offline-orders-fixture',configureServer:attach,configurePreviewServer:attach}
}
