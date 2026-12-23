const express=require("express");
const path=require("path");
const crypto=require("crypto");
const {Pool}=require("pg");
const app=express();
const PORT=process.env.PORT||3000;
const BASE_URL=(process.env.PUBLIC_BASE_URL||"").replace(/\/$/,"");
const catalog={
  school:{name:"School Management System"},
  real_estate:{name:"Real Estate Management System"},
  hospital:{name:"Hospital Management System"},
  church:{name:"Church Management System"},
  workplace:{name:"Workplace Management System"},
  office_management:{name:"Office Management System"},
  farm:{name:"Farm Management System"}
};
const db=process.env.DATABASE_URL?new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.DATABASE_SSL==="false"?false:{rejectUnauthorized:false},
  max:5,connectionTimeoutMillis:5000
}):null;
let dbReady=false;
const memoryOrders=new Map();
const memoryRecords=new Map();
const memoryActivity=new Map();
if(db)db.on("error",e=>console.error("PostgreSQL pool error:",e.message));

async function initDb(){
  if(!db){console.log("No DATABASE_URL. Using temporary in-memory project storage.");return;}
  try{
    await db.query("CREATE TABLE IF NOT EXISTS build_orders (id UUID PRIMARY KEY,product_type TEXT NOT NULL,product_name TEXT NOT NULL,customer_name TEXT NOT NULL,email TEXT NOT NULL,phone TEXT NOT NULL,organization TEXT NOT NULL,amount_pesewas BIGINT NOT NULL DEFAULT 0,currency TEXT NOT NULL DEFAULT 'GHS',status TEXT NOT NULL,payment_provider TEXT,paystack_reference TEXT UNIQUE,design_json JSONB,generated_html TEXT,password_salt TEXT,password_hash TEXT,created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW())");
    await db.query("ALTER TABLE build_orders ADD COLUMN IF NOT EXISTS password_salt TEXT");
    await db.query("ALTER TABLE build_orders ADD COLUMN IF NOT EXISTS password_hash TEXT");
    await db.query("ALTER TABLE build_orders ADD COLUMN IF NOT EXISTS device_id TEXT");
    await db.query("CREATE INDEX IF NOT EXISTS idx_build_orders_device_id ON build_orders(device_id)");
    await db.query("CREATE TABLE IF NOT EXISTS workspace_records (id UUID PRIMARY KEY,workspace_id UUID NOT NULL REFERENCES build_orders(id) ON DELETE CASCADE,collection TEXT NOT NULL,data_json JSONB NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW())");
    await db.query("CREATE INDEX IF NOT EXISTS workspace_records_lookup ON workspace_records(workspace_id,collection,created_at DESC)");
    await db.query("CREATE TABLE IF NOT EXISTS workspace_activity (id UUID PRIMARY KEY,workspace_id UUID NOT NULL REFERENCES build_orders(id) ON DELETE CASCADE,action TEXT NOT NULL,collection TEXT NOT NULL,record_id UUID,summary TEXT NOT NULL,before_json JSONB,after_json JSONB,occurred_at TIMESTAMPTZ DEFAULT NOW())");
    await db.query("CREATE INDEX IF NOT EXISTS workspace_activity_lookup ON workspace_activity(workspace_id,occurred_at DESC)");
    dbReady=true;console.log("BuildAI Studio PostgreSQL storage ready.");
  }catch(e){dbReady=false;console.error("Database unavailable; using temporary in-memory storage:",e.message);}
}
function siteUrl(req){return BASE_URL||((req.headers["x-forwarded-proto"]||req.protocol)+"://"+req.get("host"));}
function normalize(row){if(!row)return null;return{id:row.id,product_type:row.product_type,product_name:row.product_name,customer_name:row.customer_name,email:row.email||"",phone:row.phone||"",organization:row.organization,status:row.status,device_id:row.device_id||null,design_json:row.design_json||null,generated_html:row.generated_html||null,password_salt:row.password_salt||null,password_hash:row.password_hash||null,created_at:row.created_at||new Date().toISOString()};}
async function createProject(data){
  const item={id:crypto.randomUUID(),product_type:data.productId,product_name:catalog[data.productId].name,customer_name:data.customerName,email:data.email||"",phone:data.phone||"",organization:data.organization,status:"draft",device_id:data.deviceId,design_json:null,generated_html:null,password_salt:null,password_hash:null,created_at:new Date().toISOString()};
  if(dbReady){try{await db.query("INSERT INTO build_orders(id,product_type,product_name,customer_name,email,phone,organization,amount_pesewas,currency,status,payment_provider,device_id) VALUES($1,$2,$3,$4,$5,$6,$7,0,'GHS','draft','none',$8)",[item.id,item.product_type,item.product_name,item.customer_name,item.email,item.phone,item.organization,item.device_id]);return item;}catch(e){dbReady=false;console.error("Database write failed; using memory:",e.message);}}
  memoryOrders.set(item.id,item);return item;
}
async function getProject(id){
  if(dbReady){try{const r=await db.query("SELECT * FROM build_orders WHERE id=$1",[id]);return normalize(r.rows[0]);}catch(e){dbReady=false;console.error("Database read failed; using memory:",e.message);}}
  return memoryOrders.get(id)||null;
}
async function saveProject(item){
  if(dbReady){try{await db.query("UPDATE build_orders SET design_json=$1::jsonb,generated_html=$2,status=$3,password_salt=$4,password_hash=$5,updated_at=NOW() WHERE id=$6",[item.design_json?JSON.stringify(item.design_json):null,item.generated_html,item.status,item.password_salt||null,item.password_hash||null,item.id]);return;}catch(e){dbReady=false;console.error("Database update failed; using memory:",e.message);}}
  memoryOrders.set(item.id,item);
}
function parseCookieHeader(header,name){
  const prefix=name+"=";
  const entry=String(header||"").split(";").map(part=>part.trim()).find(part=>part.startsWith(prefix));
  if(!entry)return null;
  try{return decodeURIComponent(entry.slice(prefix.length));}catch(_){return null;}
}
const DEVICE_COOKIE_SECRET=process.env.COOKIE_SECRET||process.env.SESSION_SECRET||process.env.GROQ_API_KEY||crypto.randomBytes(32).toString("hex");
if(!process.env.COOKIE_SECRET)console.warn("COOKIE_SECRET is not set; using an existing server secret or a temporary process secret for device cookies.");
function deviceCookieSignature(deviceId){return crypto.createHmac("sha256",DEVICE_COOKIE_SECRET).update(deviceId).digest("hex");}
function ensureDevice(req,res,next){
  const value=parseCookieHeader(req.headers.cookie,"device_id");
  let deviceId=null;
  if(value){
    const parts=value.split(".");
    if(parts.length===2&&/^[a-f0-9]{64}$/.test(parts[0])&&/^[a-f0-9]{64}$/.test(parts[1])){
      const expected=Buffer.from(deviceCookieSignature(parts[0]),"hex");
      const supplied=Buffer.from(parts[1],"hex");
      if(expected.length===supplied.length&&crypto.timingSafeEqual(expected,supplied))deviceId=parts[0];
    }
  }
  if(!deviceId){
    deviceId=crypto.randomBytes(32).toString("hex");
    const cookieValue=encodeURIComponent(deviceId+"."+deviceCookieSignature(deviceId));
    res.append("Set-Cookie","device_id="+cookieValue+"; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000"+(process.env.NODE_ENV==="production"?"; Secure":""));
  }
  req.deviceId=deviceId;
  next();
}
function requireOwnedProject(req,res,next){
  const id=req.params.id;
  if(dbReady){
    db.query("SELECT id FROM build_orders WHERE id=$1 AND device_id=$2",[id,req.deviceId])
      .then(result=>result.rowCount?next():res.status(404).json({error:"Project not found."}))
      .catch(error=>{console.error("Check project ownership:",error.message);res.status(500).json({error:"Could not verify project ownership."});});
    return;
  }
  const item=memoryOrders.get(id);
  if(!item||item.device_id!==req.deviceId)return res.status(404).json({error:"Project not found."});
  next();
}
function capabilitiesFor(type,features){
  const common=[
    {title:"Dashboard overview",description:"A central dashboard with summary cards, key totals and recent activity."},
    {title:"Manage and edit records",description:"Create, view and edit any record. Every record table includes a clearly labelled Edit action and flexible forms for updating its information."},
    {title:"History dashboard",description:"Review a chronological audit trail of sign-ins, record creation, edits and deletions across every module, including timestamps and change details."},
    {title:"Search and filters",description:"Find records quickly and filter lists to locate information."},
    {title:"Reports and insights",description:"Review useful totals and activity summaries."},
    {title:"Responsive design",description:"A layout designed for desktop, tablet and mobile screens."}
  ];
  const details={
    school:{
      "Student records":"Student profiles, enrolment details and class information.",
      "Teacher and staff management":"Staff profiles, responsibilities and contact details.",
      "Attendance":"Daily attendance entries and attendance summaries.",
      "Class and timetable management":"Classes, subjects and timetable information.",
      "School fees and payments":"Sample fee balances and payment entries.",
      "Examinations and report cards":"Exam records and student performance summaries.",
      "Parent communication":"Parent contacts and communication notes.",
      "Inventory and library":"Books, supplies and school resource records.",
      "Financial reports":"Fee and expense summaries."
    },
    real_estate:{
      "Property listings":"Property profiles, locations, types and listing status.",
      "Tenant records":"Tenant profiles and tenancy details.",
      "Landlord records":"Landlord profiles and contact information.",
      "Rent and lease tracking":"Lease dates, rent schedules and balances.",
      "Agent management":"Agent profiles and assigned properties.",
      "Maintenance requests":"Property issues and follow-up status.",
      "Invoices and receipts":"Sample billing and receipt records.",
      "Property inspections":"Inspection dates, findings and action notes.",
      "Financial reports":"Rent, expense and property activity summaries."
    },
    hospital:{
      "Patient records":"Demo patient profiles and visit information.",
      "Appointments":"Appointment entries and schedules.",
      "Doctors and staff":"Staff profiles, roles and departments.",
      "Departments and wards":"Department and ward information.",
      "Billing and receipts":"Sample invoices, charges and receipts.",
      "Pharmacy and inventory":"Medicine and supply stock records.",
      "Laboratory requests":"Sample laboratory request tracking.",
      "Admissions and discharge":"Admission and discharge records.",
      "Reports and analytics":"Operational activity summaries."
    },
    church:{
      "Member records":"Member profiles and contact information.",
      "Departments and ministries":"Ministry teams, departments and leaders.",
      "Attendance":"Service attendance and participation summaries.",
      "Events and programmes":"Church events, meetings and programmes.",
      "Donations and offerings":"Sample contribution records and totals.",
      "Pastoral care records":"Follow-up and pastoral-care notes.",
      "Volunteer management":"Volunteer profiles and ministry assignments.",
      "Announcements":"Church notices and programme announcements.",
      "Church reports":"Membership, attendance and activity summaries."
    },
    workplace:{
      "Employee records":"Employee profiles, job titles, contact details, employment status and emergency contacts.",
      "Departments and teams":"Office departments, team membership, managers and reporting lines.",
      "Staff attendance":"Daily clock-in and clock-out records, lateness and attendance summaries.",
      "Leave management":"Leave requests, approval workflows, balances and leave calendars.",
      "Task and project tracking":"Assign tasks, set priorities and due dates, track progress and team workloads.",
      "Meeting and room bookings":"Meeting schedules, room reservations, agendas and attendance.",
      "Office assets and inventory":"Track laptops, office equipment, supplies, assignments and returns.",
      "Document management":"Organise workplace policies, forms, notices and shared documents.",
      "Expense requests and approvals":"Submit office expense requests, route approvals and record decisions.",
      "Workplace announcements":"Publish internal notices, updates and staff communications.",
      "Performance reviews":"Record objectives, feedback, review dates and development actions.",
      "Workplace reports":"Attendance, leave, task completion, asset and expense summaries."
    },
    office_management:{
      "Visitor and reception management":"Register visitors, record the people they are meeting, arrival and departure times, and visitor status.",
      "Correspondence and mail register":"Log incoming and outgoing letters, parcels, reference numbers, recipients and follow-up actions.",
      "Meeting rooms and office calendar":"Schedule meetings, reserve rooms, record agendas and track attendance.",
      "Facilities and maintenance requests":"Track office repairs, cleaning, utilities, service requests and resolution status.",
      "Office supplies and procurement":"Monitor stationery and consumables, stock levels, purchase requests, suppliers and deliveries.",
      "Document and file register":"Organise office documents, file references, categories, owners and review dates.",
      "Administrative tasks and follow-ups":"Assign office tasks, responsible staff, priorities, due dates and completion status.",
      "Office asset register":"Track furniture, computers, equipment, locations, assigned custodians and condition.",
      "Invoices and expense records":"Record supplier invoices, office expenses, payment status and supporting notes.",
      "Staff and department directory":"Maintain staff contact details, office roles, departments and internal extensions.",
      "Announcements and notices":"Publish office notices, circulars, procedures and important updates.",
      "Office operations reports":"Summarise visitors, correspondence, room use, supplies, maintenance and expenses."
    },
    farm:{
      "Farm profiles":"Farm names, locations, land sizes, ownership and farm IDs.",
      "Farm plots and land records":"Track fields, plot sizes, soil notes, irrigation and boundaries.",
      "Crop planning and planting":"Record crop varieties, planting dates, expected yields and growing stages.",
      "Seeds and input inventory":"Track seed, fertiliser, chemicals, feed and other farm inputs.",
      "Farm workers and tasks":"Worker profiles, assigned farm tasks, work days and wages.",
      "Harvest records and weighing":"Record crop, plot, harvest date, quantity, weight unit, grade and yield.",
      "Produce stock and storage":"Track harvested produce, store locations, batches, losses and available stock.",
      "Sales and buyers":"Record buyers, quantities sold, unit prices, totals and balances due.",
      "Farm expenses and budgets":"Track labour, transport, inputs, equipment and other operating costs.",
      "Equipment and machinery":"Register tractors, tools, service schedules and equipment use.",
      "Weather and irrigation logs":"Record rainfall, irrigation, weather observations and crop notes.",
      "Farm productivity reports":"Compare planted area, harvest yield, stock, sales, expenses and profit estimates."
    }
  };
  return common.concat((features||[]).map(name=>({title:name,description:(details[type]&&details[type][name])||("A dedicated area for managing "+name.toLowerCase()+".")})));
}

function passwordHash(password,salt){
  return crypto.scryptSync(password,salt,64).toString("hex");
}
function sessionSecret(){
  return process.env.SESSION_SECRET||process.env.GROQ_API_KEY||"";
}
function sessionSignature(workspaceId,expires){
  return crypto.createHmac("sha256",sessionSecret()).update(workspaceId+"."+expires).digest("hex");
}
function hasWorkspaceSession(req,workspaceId){
  const cookie=String(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("buildai_session="));
  if(!cookie||!sessionSecret())return false;
  const value=decodeURIComponent(cookie.slice("buildai_session=".length));
  const parts=value.split(".");
  if(parts.length!==3||parts[0]!==workspaceId)return false;
  const expires=Number(parts[1]);
  if(!Number.isFinite(expires)||expires<Date.now())return false;
  const expected=Buffer.from(sessionSignature(parts[0],parts[1]),"hex");
  const supplied=Buffer.from(parts[2],"hex");
  return expected.length===supplied.length&&crypto.timingSafeEqual(expected,supplied);
}
function setWorkspaceCookie(res,workspaceId){
  const expires=String(Date.now()+7*24*60*60*1000);
  const value=workspaceId+"."+expires+"."+sessionSignature(workspaceId,expires);
  res.setHeader("Set-Cookie","buildai_session="+encodeURIComponent(value)+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800");
}
function validCollection(value){
  return typeof value==="string"&&/^[a-z0-9_-]{1,60}$/.test(value);
}
async function logWorkspaceActivity(workspaceId,action,collection,recordId,summary,before=null,after=null){
  const event={
    id:crypto.randomUUID(),workspace_id:workspaceId,action,
    collection:collection||"system",record_id:recordId||null,
    summary:String(summary||"Workspace activity").slice(0,500),
    before_json:before,after_json:after,occurred_at:new Date().toISOString()
  };
  if(dbReady){
    try{
      await db.query(
        "INSERT INTO workspace_activity(id,workspace_id,action,collection,record_id,summary,before_json,after_json) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)",
        [event.id,event.workspace_id,event.action,event.collection,event.record_id,event.summary,before===null?null:JSON.stringify(before),after===null?null:JSON.stringify(after)]
      );
      return;
    }catch(e){console.error("Could not write workspace activity:",e.message);}
  }
  memoryActivity.set(event.id,event);
}
function workspaceLoginPage(workspace){
  const rawName=String(workspace.design_json&&workspace.design_json.systemName||workspace.organization||workspace.product_name);
  const name=rawName.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · '+name+'</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:#111827;font-family:Arial,sans-serif;color:#f8fafc}.card{width:min(100%,420px);background:#1f2937;border:1px solid #475569;border-radius:18px;padding:28px;box-shadow:0 20px 60px #0006}h1{font-size:24px;margin:0 0 10px}p{color:#cbd5e1;line-height:1.6;font-size:14px}label{display:block;margin:18px 0 7px;font-size:13px}input{width:100%;padding:13px;border-radius:9px;border:1px solid #64748b;background:#0f172a;color:white;font-size:16px}button{width:100%;margin-top:16px;padding:13px;border:0;border-radius:9px;background:#b6f36b;color:#17220d;font-weight:800;font-size:15px;cursor:pointer}#err{color:#fca5a5;min-height:20px;font-size:13px}</style></head><body><form class="card" id="login"><h1>'+name+'</h1><p>This workplace has a private management system. Enter the access password provided by the system owner.</p><label for="pw">Workspace password</label><input id="pw" type="password" autocomplete="current-password" required><div id="err"></div><button type="submit">Open management system</button></form><script>document.getElementById("login").addEventListener("submit",async e=>{e.preventDefault();const err=document.getElementById("err"),button=e.currentTarget.querySelector("button");button.disabled=true;button.textContent="Checking...";err.textContent="";try{const r=await fetch("/api/workspaces/'+workspace.id+'/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:document.getElementById("pw").value})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not sign in.");location.reload();}catch(x){err.textContent=x.message;}finally{button.disabled=false;button.textContent="Open management system";}});</script></body></html>';
}


app.set("trust proxy",1);
app.use(express.json({limit:"2mb"}));
app.use(ensureDevice);
app.use(express.static(path.join(__dirname,"public")));
app.get("/api/health",(req,res)=>res.json({ok:true,databaseReady:dbReady,storageMode:dbReady?"postgresql":"temporary-memory",aiConfigured:Boolean(process.env.GROQ_API_KEY),paymentsRequired:false}));
app.get("/api/catalog",(req,res)=>res.json({products:Object.entries(catalog).map(([id,p])=>({id,name:p.name}))}));

app.get("/api/orders",async(req,res)=>{
  try{
    if(dbReady){
      const result=await db.query("SELECT id,product_type,product_name,organization,status,created_at,updated_at FROM build_orders WHERE device_id=$1 ORDER BY updated_at DESC NULLS LAST,created_at DESC",[req.deviceId]);
      return res.json({orders:result.rows});
    }
    const orders=Array.from(memoryOrders.values()).filter(item=>item.device_id===req.deviceId).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).map(item=>({id:item.id,product_type:item.product_type,product_name:item.product_name,organization:item.organization,status:item.status,created_at:item.created_at,updated_at:item.updated_at||item.created_at}));
    return res.json({orders});
  }catch(e){console.error("List projects:",e);return res.status(500).json({error:"Could not load your projects."});}
});

app.post("/api/orders",async(req,res)=>{
  try{
    const productId=String(req.body.productId||"");
    const customerName=String(req.body.customerName||"").trim();
    const organization=String(req.body.organization||"").trim();
    const email=String(req.body.email||"").trim().toLowerCase();
    const phone=String(req.body.phone||"").trim();
    if(!catalog[productId])return res.status(400).json({error:"Choose a management system."});
    if(customerName.length<2||customerName.length>120)return res.status(400).json({error:"Enter your name."});
    if(organization.length<2||organization.length>160)return res.status(400).json({error:"Enter your organisation name."});
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:"Enter a valid email or leave it blank."});
    const item=await createProject({productId,customerName,organization,email,phone,deviceId:req.deviceId});
    return res.json({ok:true,id:item.id,nextUrl:"/builder.html?order="+encodeURIComponent(item.id)});
  }catch(e){console.error("Start project:",e);return res.status(500).json({error:"Could not start the project. Please try again."});}
});

app.get("/api/orders/:id/preview",requireOwnedProject,async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||!o.generated_html)return res.status(404).json({error:"No generated preview exists yet."});
    return res.json({ok:true,systemName:o.design_json&&o.design_json.systemName||o.organization,html:o.generated_html,capabilities:capabilitiesFor(o.product_type,o.design_json&&o.design_json.features||[])});
  }catch(e){console.error("Load project preview:",e);return res.status(500).json({error:"Could not load the saved preview."});}
});

app.get("/api/orders/:id",requireOwnedProject,async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o)return res.status(404).json({error:"Project not found. Start a new project from the home page."});
    return res.json({id:o.id,productId:o.product_type,productName:o.product_name,customerName:o.customer_name,organization:o.organization,status:o.status,design:o.design_json,hasGeneratedHTML:Boolean(o.generated_html),deployedUrl:o.status==="deployed"?siteUrl(req)+"/app/"+o.id:null,createdAt:o.created_at});
  }catch(e){console.error("Load project:",e);return res.status(500).json({error:"Could not load this project."});}
});

app.post("/api/orders/:id/build",requireOwnedProject,async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o)return res.status(404).json({error:"Project not found."});
    if(!process.env.GROQ_API_KEY)return res.status(503).json({error:"AI generation is not configured. Add GROQ_API_KEY in Render Environment."});
    const d=req.body||{};
    const systemName=String(d.systemName||o.organization).trim().slice(0,120);
    const primaryColor=/^#[0-9a-fA-F]{6}$/.test(d.primaryColor)?d.primaryColor:"#6B1A2A";
    const accentColor=/^#[0-9a-fA-F]{6}$/.test(d.accentColor)?d.accentColor:"#C9A84C";
    const style=String(d.style||"Rich and bold professional").slice(0,80);
    const notes=String(d.notes||"").slice(0,3000);
    const features=Array.isArray(d.features)?d.features.map(v=>String(v).slice(0,80)).slice(0,30):[];
    if(!features.length)return res.status(400).json({error:"Select at least one feature to develop."});
    o.design_json={systemName,primaryColor,accentColor,style,features,notes};
    o.status="design_submitted";await saveProject(o);
    const capabilities=capabilitiesFor(o.product_type,features);
    const prompt=[
      "Create a complete, polished and responsive management-system web application prototype.",
      "Institution type: "+o.product_type.replace("_"," "),
      "Organisation name: "+o.organization,
      "System name: "+systemName,
      "Organisation: "+o.organization,
      "Visual style: "+style,
      "Main colour: "+primaryColor,
      "Accent colour: "+accentColor,
      "Required modules: "+features.join(", "),
      "Special requirements: "+notes,
      "Build a professional dashboard with navigation, KPI cards, charts or visual summaries, searchable and filterable data tables, add/edit forms, and a useful screen for every selected module.",
      "Every data table MUST include a visible button labelled exactly Edit on every record row. Clicking Edit must open a form or modal pre-filled with that record, allow the user to change any of its information, and save the changes through PUT /api/workspaces/"+o.id+"/records/:recordId. Include an Add Record action too. Do not make the Edit button decorative or inert. Support flexible record fields, including optional extra notes/details where appropriate.",
      "Add a first-class History item in the main navigation and a History dashboard screen. It must load GET /api/workspaces/"+o.id+"/history?limit=500 and display the newest events first in a searchable/filterable table with timestamp, action (login, created, updated, deleted), module/collection, record ID and summary. Show before/after values for edited records in a detail panel or expandable row. Refresh the history after successful create/edit/delete operations. Use the same-origin API, not localStorage, so audit history persists for everyone in the workspace. In the builder preview, the workspace may not yet have a published login session; handle a 401 response gracefully and show a note that live history becomes available after the workspace is published and signed in.",
      "For a workplace system, include employee and department directories, staff attendance, leave requests and approvals, task boards, meeting-room schedules, assets, expenses and workplace announcements. Include role-aware navigation for administrator, manager, HR, finance, team leader and employee demo roles.",
      "For an office management system, focus on office administration: a reception dashboard, visitor log with check-in/check-out, incoming and outgoing correspondence register, meeting and room bookings, facilities and maintenance requests, supplies and procurement, document and file register, office asset register, administrative task follow-ups, supplier invoices and expense records, staff directory, notices and office operations reports. Include administrator, receptionist, office manager, facilities, procurement and finance demo roles.",
      "For a farm system, include farm and plot records, crop planning, planting schedules, input inventory, workers and tasks, harvest weighing with units, produce stock and storage, buyers, sales, outstanding buyer balances, expenses, machinery, weather and yield reports.",
      "For a school system, include student, teacher, class, attendance, fees, examination, parent and student portal screens. For real estate, include property, landlord, tenant, leases, rent, maintenance and sales screens. For hospital, use fictional demo records only. For church, include members, ministries, attendance, events and contributions.",
      "Make front-end controls work: navigation, tabs, search, filters, add/edit forms and sample data interactions. Use realistic fictional demo records. Make the design polished and appropriate for this organisation.",
      "Shared data persistence is required. This workspace ID is "+o.id+". Use the same-origin JSON API /api/workspaces/"+o.id+"/records?collection=<collection_name>. GET returns {records:[{id,data,createdAt,updatedAt}]}. POST JSON {collection:<lowercase_name>,data:{...}} creates a record. PUT /api/workspaces/"+o.id+"/records/:recordId with JSON {data:{...}} edits it. DELETE /api/workspaces/"+o.id+"/records/:recordId removes it. Use fetch with credentials:'same-origin'. Load records from the API when each screen opens and refresh after create/edit/delete; do not rely only on localStorage. All staff using the same published workspace should see shared saved records after signing in.",
      "Use one self-contained HTML document with CSS and JavaScript. Do not rely on third-party assets or third-party APIs. Use the provided same-origin workspace records API for saved business records; do not add another login service.",
      "Do not claim that individual staff accounts, role-specific permissions, payment gateways, SMS, email, or external integrations are connected unless implemented. The shared workspace password protects access. For hospital systems, use demo data only and state that it is not for real patient records.",
      "Return only a complete HTML document without Markdown code fences."
    ].join("\n\n");
    const base=(process.env.AI_BASE_URL||"https://api.groq.com/openai/v1").replace(/\/$/,"");
    const model=process.env.AI_MODEL||"openai/gpt-oss-120b";
    const response=await fetch(base+"/chat/completions",{
      method:"POST",
      headers:{Authorization:"Bearer "+process.env.GROQ_API_KEY,"Content-Type":"application/json"},
      body:JSON.stringify({model,temperature:0.25,max_tokens:7000,messages:[
        {role:"system",content:"You are BuildAI Studio, a senior product designer and front-end application builder. Return one complete, attractive, functional demo management application as a single HTML document. Return HTML only."},
        {role:"user",content:prompt}
      ]})
    });
    const data=await response.json();
    if(!response.ok){console.error("AI generation:",data);return res.status(502).json({error:data.error&&data.error.message?data.error.message:"AI generation failed."});}
    let html=data.choices&&data.choices[0]&&data.choices[0].message?data.choices[0].message.content||"":"";
    html=html.replace(/^\x60{3}html\s*/i,"").replace(/^\x60{3}\s*/i,"").replace(/\s*\x60{3}$/,"").trim();
    if(!/<html[\s>]/i.test(html)||html.length<500)return res.status(502).json({error:"The AI returned an incomplete system. Please press Develop again."});
    o.generated_html=html;o.status="generated";await saveProject(o);
    return res.json({ok:true,systemName,html,capabilities});
  }catch(e){console.error("Develop system:",e);return res.status(500).json({error:"Could not develop the management system. Please try again."});}
});

app.post("/api/orders/:id/deploy",requireOwnedProject,async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||!o.generated_html)return res.status(409).json({error:"Develop your management system first, then deploy it."});
    if(!dbReady)return res.status(503).json({error:"Secure publishing needs a working PostgreSQL connection so your workplace data and password are saved safely. Fix DATABASE_URL in Render, then try Deploy again."});
    const password=String(req.body&&req.body.password||"");
    if(password.length<8||password.length>128)return res.status(400).json({error:"Choose a workspace password with at least 8 characters."});
    const salt=crypto.randomBytes(16).toString("hex");
    o.password_salt=salt;o.password_hash=passwordHash(password,salt);o.status="deployed";await saveProject(o);
    return res.json({ok:true,status:"deployed",url:siteUrl(req)+"/app/"+o.id,access:"password"});
  }catch(e){console.error("Deploy:",e);return res.status(500).json({error:"Could not publish this prototype. Please try again."});}
});

app.get("/app/:id",async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||o.status!=="deployed"||!o.generated_html)return res.status(404).send("This management system has not been deployed.");
    if(!o.password_hash)return res.status(403).send("This deployment must be republished with a workspace password.");
    if(!hasWorkspaceSession(req,o.id)){res.setHeader("Content-Type","text/html; charset=utf-8");return res.send(workspaceLoginPage(o));}
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' https:; form-action 'self'; base-uri 'self'; frame-ancestors 'none'");
    return res.send(o.generated_html);
  }catch(e){console.error("Open deployment:",e);return res.status(500).send("Could not open this deployment.");}
});
app.post("/api/workspaces/:id/login",async(req,res)=>{
  try{
    const workspace=await getProject(req.params.id);
    if(!workspace||workspace.status!=="deployed"||!workspace.password_hash||!workspace.password_salt)return res.status(404).json({error:"Workspace not found or not published."});
    const password=String(req.body&&req.body.password||"");
    const expected=Buffer.from(workspace.password_hash,"hex"),actual=Buffer.from(passwordHash(password,workspace.password_salt),"hex");
    if(expected.length!==actual.length||!crypto.timingSafeEqual(expected,actual))return res.status(401).json({error:"That password is not correct."});
    setWorkspaceCookie(res,workspace.id);
    await logWorkspaceActivity(workspace.id,"login","system",null,"Workspace signed in");
    return res.json({ok:true});
  }catch(e){console.error("Workspace login:",e);return res.status(500).json({error:"Could not sign in. Please try again."});}
});
function requireWorkspace(req,res,next){
  if(!hasWorkspaceSession(req,req.params.id))return res.status(401).json({error:"Sign in to this workspace first."});
  next();
}
app.get("/api/workspaces/:id/history",requireWorkspace,async(req,res)=>{
  try{
    const requested=Number.parseInt(String(req.query.limit||"200"),10);
    const limit=Number.isFinite(requested)?Math.min(500,Math.max(1,requested)):200;
    if(dbReady){
      const result=await db.query(
        "SELECT id,action,collection,record_id,summary,before_json,after_json,occurred_at FROM workspace_activity WHERE workspace_id=$1 ORDER BY occurred_at DESC LIMIT $2",
        [req.params.id,limit]
      );
      return res.json({activities:result.rows.map(row=>({
        id:row.id,action:row.action,collection:row.collection,recordId:row.record_id,
        summary:row.summary,before:row.before_json,after:row.after_json,occurredAt:row.occurred_at
      }))});
    }
    const activities=Array.from(memoryActivity.values())
      .filter(row=>row.workspace_id===req.params.id)
      .sort((a,b)=>new Date(b.occurred_at)-new Date(a.occurred_at))
      .slice(0,limit)
      .map(row=>({
        id:row.id,action:row.action,collection:row.collection,recordId:row.record_id,
        summary:row.summary,before:row.before_json,after:row.after_json,occurredAt:row.occurred_at
      }));
    return res.json({activities});
  }catch(e){console.error("Load workspace history:",e);return res.status(500).json({error:"Could not load workspace history."});}
});
app.get("/api/workspaces/:id/records",requireWorkspace,async(req,res)=>{
  try{
    const collection=String(req.query.collection||"");
    if(!validCollection(collection))return res.status(400).json({error:"A valid collection name is required."});
    if(dbReady){
      const result=await db.query("SELECT id,data_json,created_at,updated_at FROM workspace_records WHERE workspace_id=$1 AND collection=$2 ORDER BY created_at DESC LIMIT 1000",[req.params.id,collection]);
      return res.json({records:result.rows.map(row=>({id:row.id,data:row.data_json,createdAt:row.created_at,updatedAt:row.updated_at}))});
    }
    const rows=Array.from(memoryRecords.values()).filter(row=>row.workspace_id===req.params.id&&row.collection===collection);
    return res.json({records:rows.map(row=>({id:row.id,data:row.data,createdAt:row.created_at,updatedAt:row.updated_at}))});
  }catch(e){console.error("List workspace records:",e);return res.status(500).json({error:"Could not load records."});}
});
app.post("/api/workspaces/:id/records",requireWorkspace,async(req,res)=>{
  try{
    const collection=String(req.body&&req.body.collection||"");
    const data=req.body&&req.body.data;
    if(!validCollection(collection)||!data||typeof data!=="object"||Array.isArray(data))return res.status(400).json({error:"Provide a valid collection and record object."});
    if(Buffer.byteLength(JSON.stringify(data),"utf8")>50000)return res.status(413).json({error:"A record must be smaller than 50 KB."});
    const id=crypto.randomUUID();
    if(dbReady){const q=await db.query("INSERT INTO workspace_records(id,workspace_id,collection,data_json) VALUES($1,$2,$3,$4::jsonb) RETURNING id,data_json,created_at,updated_at",[id,req.params.id,collection,JSON.stringify(data)]);const row=q.rows[0];await logWorkspaceActivity(req.params.id,"created",collection,id,"Created a "+collection.replace(/[_-]/g," ")+" record",null,row.data_json);return res.status(201).json({id:row.id,data:row.data_json,createdAt:row.created_at,updatedAt:row.updated_at});}
    const row={id,workspace_id:req.params.id,collection,data,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};memoryRecords.set(id,row);await logWorkspaceActivity(req.params.id,"created",collection,id,"Created a "+collection.replace(/[_-]/g," ")+" record",null,data);return res.status(201).json({id,data,createdAt:row.created_at,updatedAt:row.updated_at});
  }catch(e){console.error("Create workspace record:",e);return res.status(500).json({error:"Could not save this record."});}
});
app.put("/api/workspaces/:id/records/:recordId",requireWorkspace,async(req,res)=>{
  try{
    const data=req.body&&req.body.data;
    if(!data||typeof data!=="object"||Array.isArray(data))return res.status(400).json({error:"Provide a record object."});
    if(Buffer.byteLength(JSON.stringify(data),"utf8")>50000)return res.status(413).json({error:"A record must be smaller than 50 KB."});
    if(dbReady){const existing=await db.query("SELECT collection,data_json FROM workspace_records WHERE id=$1 AND workspace_id=$2",[req.params.recordId,req.params.id]);if(!existing.rowCount)return res.status(404).json({error:"Record not found."});const q=await db.query("UPDATE workspace_records SET data_json=$1::jsonb,updated_at=NOW() WHERE id=$2 AND workspace_id=$3 RETURNING id,data_json,created_at,updated_at",[JSON.stringify(data),req.params.recordId,req.params.id]);const row=q.rows[0];const previous=existing.rows[0];await logWorkspaceActivity(req.params.id,"updated",previous.collection,req.params.recordId,"Edited a "+previous.collection.replace(/[_-]/g," ")+" record",previous.data_json,row.data_json);return res.json({id:row.id,data:row.data_json,createdAt:row.created_at,updatedAt:row.updated_at});}
    const row=memoryRecords.get(req.params.recordId);if(!row||row.workspace_id!==req.params.id)return res.status(404).json({error:"Record not found."});const previous={...row.data};row.data=data;row.updated_at=new Date().toISOString();await logWorkspaceActivity(req.params.id,"updated",row.collection,row.id,"Edited a "+row.collection.replace(/[_-]/g," ")+" record",previous,data);return res.json({id:row.id,data,createdAt:row.created_at,updatedAt:row.updated_at});
  }catch(e){console.error("Update workspace record:",e);return res.status(500).json({error:"Could not update this record."});}
});
app.delete("/api/workspaces/:id/records/:recordId",requireWorkspace,async(req,res)=>{
  try{
    if(dbReady){const existing=await db.query("SELECT collection,data_json FROM workspace_records WHERE id=$1 AND workspace_id=$2",[req.params.recordId,req.params.id]);if(!existing.rowCount)return res.status(404).json({error:"Record not found."});await db.query("DELETE FROM workspace_records WHERE id=$1 AND workspace_id=$2",[req.params.recordId,req.params.id]);const previous=existing.rows[0];await logWorkspaceActivity(req.params.id,"deleted",previous.collection,req.params.recordId,"Deleted a "+previous.collection.replace(/[_-]/g," ")+" record",previous.data_json,null);return res.json({ok:true});}
    const row=memoryRecords.get(req.params.recordId);if(!row||row.workspace_id!==req.params.id)return res.status(404).json({error:"Record not found."});memoryRecords.delete(req.params.recordId);await logWorkspaceActivity(req.params.id,"deleted",row.collection,row.id,"Deleted a "+row.collection.replace(/[_-]/g," ")+" record",row.data,null);return res.json({ok:true});
  }catch(e){console.error("Delete workspace record:",e);return res.status(500).json({error:"Could not delete this record."});}
});
app.get("/api/deployed/:id/content",(req,res)=>res.status(410).send("This content route is no longer used. Open the published workspace link instead."));
app.get("/api/orders/:id/export",requireOwnedProject,async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||!o.generated_html)return res.status(404).send("No generated application found.");
    const name=o.product_name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"management-system";
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("Content-Disposition",'attachment; filename="'+name+'.html"');
    return res.send(o.generated_html);
  }catch(e){console.error("Export:",e);return res.status(500).send("Could not export this application.");}
});
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
initDb().finally(()=>app.listen(PORT,()=>console.log("BuildAI Studio running on port "+PORT)));
