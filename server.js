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
  workplace:{name:"Workplace Management System"}
};
const db=process.env.DATABASE_URL?new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.DATABASE_SSL==="false"?false:{rejectUnauthorized:false},
  max:5,connectionTimeoutMillis:5000
}):null;
let dbReady=false;
const memoryOrders=new Map();
if(db)db.on("error",e=>console.error("PostgreSQL pool error:",e.message));

async function initDb(){
  if(!db){console.log("No DATABASE_URL. Using temporary in-memory project storage.");return;}
  try{
    await db.query("CREATE TABLE IF NOT EXISTS build_orders (id UUID PRIMARY KEY,product_type TEXT NOT NULL,product_name TEXT NOT NULL,customer_name TEXT NOT NULL,email TEXT NOT NULL,phone TEXT NOT NULL,organization TEXT NOT NULL,amount_pesewas BIGINT NOT NULL DEFAULT 0,currency TEXT NOT NULL DEFAULT 'GHS',status TEXT NOT NULL,payment_provider TEXT,paystack_reference TEXT UNIQUE,design_json JSONB,generated_html TEXT,created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW())");
    dbReady=true;console.log("BuildAI Studio PostgreSQL storage ready.");
  }catch(e){dbReady=false;console.error("Database unavailable; using temporary in-memory storage:",e.message);}
}
function siteUrl(req){return BASE_URL||((req.headers["x-forwarded-proto"]||req.protocol)+"://"+req.get("host"));}
function normalize(row){if(!row)return null;return{id:row.id,product_type:row.product_type,product_name:row.product_name,customer_name:row.customer_name,email:row.email||"",phone:row.phone||"",organization:row.organization,status:row.status,design_json:row.design_json||null,generated_html:row.generated_html||null,created_at:row.created_at||new Date().toISOString()};}
async function createProject(data){
  const item={id:crypto.randomUUID(),product_type:data.productId,product_name:catalog[data.productId].name,customer_name:data.customerName,email:data.email||"",phone:data.phone||"",organization:data.organization,status:"draft",design_json:null,generated_html:null,created_at:new Date().toISOString()};
  if(dbReady){try{await db.query("INSERT INTO build_orders(id,product_type,product_name,customer_name,email,phone,organization,amount_pesewas,currency,status,payment_provider) VALUES($1,$2,$3,$4,$5,$6,$7,0,'GHS','draft','none')",[item.id,item.product_type,item.product_name,item.customer_name,item.email,item.phone,item.organization]);return item;}catch(e){dbReady=false;console.error("Database write failed; using memory:",e.message);}}
  memoryOrders.set(item.id,item);return item;
}
async function getProject(id){
  if(dbReady){try{const r=await db.query("SELECT * FROM build_orders WHERE id=$1",[id]);return normalize(r.rows[0]);}catch(e){dbReady=false;console.error("Database read failed; using memory:",e.message);}}
  return memoryOrders.get(id)||null;
}
async function saveProject(item){
  if(dbReady){try{await db.query("UPDATE build_orders SET design_json=$1::jsonb,generated_html=$2,status=$3,updated_at=NOW() WHERE id=$4",[item.design_json?JSON.stringify(item.design_json):null,item.generated_html,item.status,item.id]);return;}catch(e){dbReady=false;console.error("Database update failed; using memory:",e.message);}}
  memoryOrders.set(item.id,item);
}
function capabilitiesFor(type,features){
  const common=[
    {title:"Dashboard overview",description:"A central dashboard with summary cards, key totals and recent activity."},
    {title:"Manage records",description:"Create, view, edit and organise records using forms and tables."},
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
    }
  };
  return common.concat((features||[]).map(name=>({title:name,description:(details[type]&&details[type][name])||("A dedicated area for managing "+name.toLowerCase()+".")})));
}

app.use(express.json({limit:"2mb"}));
app.use(express.static(path.join(__dirname,"public")));
app.get("/api/health",(req,res)=>res.json({ok:true,databaseReady:dbReady,storageMode:dbReady?"postgresql":"temporary-memory",aiConfigured:Boolean(process.env.GROQ_API_KEY),paymentsRequired:false}));
app.get("/api/catalog",(req,res)=>res.json({products:Object.entries(catalog).map(([id,p])=>({id,name:p.name}))}));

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
    const item=await createProject({productId,customerName,organization,email,phone});
    return res.json({ok:true,id:item.id,nextUrl:"/builder.html?order="+encodeURIComponent(item.id)});
  }catch(e){console.error("Start project:",e);return res.status(500).json({error:"Could not start the project. Please try again."});}
});

app.get("/api/orders/:id",async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o)return res.status(404).json({error:"Project not found. Start a new project from the home page."});
    return res.json({id:o.id,productId:o.product_type,productName:o.product_name,customerName:o.customer_name,organization:o.organization,status:o.status,design:o.design_json,hasGeneratedHTML:Boolean(o.generated_html),deployedUrl:o.status==="deployed"?siteUrl(req)+"/app/"+o.id:null,createdAt:o.created_at});
  }catch(e){console.error("Load project:",e);return res.status(500).json({error:"Could not load this project."});}
});

app.post("/api/orders/:id/build",async(req,res)=>{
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
      "For a workplace system, include employee and department directories, staff attendance, leave requests and approvals, task boards, meeting-room schedules, assets, expenses and workplace announcements. Include role-aware navigation for administrator, manager, HR, finance, team leader and employee demo roles.",
      "For a school system, include student, teacher, class, attendance, fees, examination, parent and student portal screens. For real estate, include property, landlord, tenant, leases, rent, maintenance and sales screens. For hospital, use fictional demo records only. For church, include members, ministries, attendance, events and contributions.",
      "Make front-end controls work: navigation, tabs, search, filters, add/edit forms and sample data interactions. Use realistic fictional demo records. Make the design polished and appropriate for this organisation.",
      "Use one self-contained HTML document with CSS and JavaScript. Do not rely on external assets, external APIs, login services, or a real database.",
      "Do not claim that real authentication, payments, SMS, email, or external integrations are connected. For hospital systems, use demo data only and state that it is not for real patient records.",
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

app.post("/api/orders/:id/deploy",async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||!o.generated_html)return res.status(409).json({error:"Develop your management system first, then deploy it."});
    o.status="deployed";await saveProject(o);
    return res.json({ok:true,status:"deployed",url:siteUrl(req)+"/app/"+o.id});
  }catch(e){console.error("Deploy:",e);return res.status(500).json({error:"Could not publish this prototype. Please try again."});}
});

app.get("/app/:id",async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||o.status!=="deployed"||!o.generated_html)return res.status(404).send("This management system has not been deployed.");
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    return res.send(o.generated_html);
  }catch(e){console.error("Open deployment:",e);return res.status(500).send("Could not open this deployment.");}
});
app.get("/api/deployed/:id/content",async(req,res)=>{
  try{
    const o=await getProject(req.params.id);
    if(!o||o.status!=="deployed"||!o.generated_html)return res.status(404).send("Deployment not found.");
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'");
    return res.send(o.generated_html);
  }catch(e){console.error("Read deployed content:",e);return res.status(500).send("Could not load this deployment.");}
});
app.get("/api/orders/:id/export",async(req,res)=>{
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
