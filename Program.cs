using System.Security.Cryptography;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

if (args is ["--healthcheck"])
{
    try
    {
        using var client = new HttpClient(new HttpClientHandler { UseProxy = false })
            { Timeout = TimeSpan.FromSeconds(3) };
        using var response = await client.GetAsync("http://127.0.0.1:8187/api/state");
        Environment.ExitCode = response.IsSuccessStatusCode ? 0 : 1;
    }
    catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
    {
        Environment.ExitCode = 1;
    }
    return;
}

var builder=WebApplication.CreateBuilder(args);
if(builder.Configuration["urls"]==null)builder.WebHost.UseUrls("http://127.0.0.1:8187");
builder.Services.AddAuthentication("panel").AddCookie("panel",o=>{
  o.Cookie.Name="EncapsUsers";
 o.Events.OnValidatePrincipal=c=>{
  if(!c.HttpContext.RequestServices.GetRequiredService<Accounts>().Active(c.Principal!))c.RejectPrincipal();
  return Task.CompletedTask;
 };
 o.Cookie.SameSite=SameSiteMode.Strict;
 o.ExpireTimeSpan=TimeSpan.FromMinutes(30);
 o.Events.OnRedirectToLogin=c=>{c.Response.StatusCode=401;return Task.CompletedTask;};
 o.Events.OnRedirectToAccessDenied=c=>{c.Response.StatusCode=403;return Task.CompletedTask;};
});
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(o=>{o.RejectionStatusCode=429;o.AddFixedWindowLimiter("signin",p=>{p.PermitLimit=8;p.Window=TimeSpan.FromMinutes(1);});});
var dir=Environment.GetEnvironmentVariable("ENCAPS_DATA_DIR")??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"EncapsMonitorDemo");
Directory.CreateDirectory(dir);

var hashFile=Path.Combine(dir,"operator.hash");
var hasher=new PasswordHasher<string>();
if(!File.Exists(hashFile)){
 var pin=RandomNumberGenerator.GetInt32(10000000,100000000).ToString();
 File.WriteAllText(Path.Combine(dir,"operator.txt"),"Оператор · operator"+Environment.NewLine+pin);
 File.WriteAllText(hashFile,hasher.HashPassword("operator",pin));
}
var hash=File.ReadAllText(hashFile);
var accounts=new Accounts(dir,hash);
builder.Services.AddSingleton(accounts);
var app=builder.Build();
var path=Path.Combine(dir,"events.json");
var state=File.Exists(path)?JsonSerializer.Deserialize<State>(File.ReadAllText(path))!:new State(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),new());
using var journal=new Journal(dir,Now(),Math.Max(100,state.Acks.Keys.DefaultIfEmpty(0).Max()));
var started=Now();
var incidents=new Dictionary<int,Incident>();
var activeIds=new HashSet<int>();
var lostIds=new HashSet<int>();
long? lastGood=null;
var gate=new object();
var limits=new Limits(dir);
limits.Load();
int serial=journal.LastId;
await using var telemetry=new Telemetry();
List<Reading> latest=[];
string health="loading";
var faults=new Dictionary<(int,int),object>();
var faultIds=new Dictionary<(int,int),int>();
long Now()=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
var valid=new Dictionary<(int,int),Reading>(Telemetry.Tanks.Length*3);
void Sample(bool changed=false){
 if(health!="ok")return;
 var now=Now();
 valid.Clear();
 foreach(var r in latest)if(now-r.At<=35000)valid.Add((r.Tank,r.Channel),r);
 limits.Tick(now,valid,()=>++serial);
 foreach(var n in Telemetry.Tanks)for(int i=0;i<3;i++){
  var key=(n,i);
  var reading=valid.GetValueOrDefault(key);
  if(reading?.Value==null){
   if(!faults.ContainsKey(key)){
    int id=++serial;
    faultIds[key]=id;
    faults[key]=new {tank=n,channel=i,since=now,id};
   }
  }else{faults.Remove(key);faultIds.Remove(key);}
 }
 activeIds.Clear();
 lostIds.Clear();
 activeIds.UnionWith(faultIds.Values);
 foreach(var trip in limits.Trips.Values)if(trip.Id>0)activeIds.Add(trip.Id);
 foreach(var (id,item) in incidents){
  if(activeIds.Contains(id))continue;
  if(faultIds.ContainsKey((item.Tank,item.Channel)))lostIds.Add(id);
  incidents.Remove(id);
 }
 foreach(var (key,id) in faultIds){
  if(incidents.ContainsKey(id))continue;
  var r=latest.Find(x=>x.Tank==key.Item1&&x.Channel==key.Item2);
  var reason=r==null?"Нет данных":now-r.At>35000?"Нет обновлений":"Ошибка "+r.Error;
  incidents[id]=new(id,key.Item1,key.Item2,now,"fault",reason,null,null);
 }
 foreach(var t in limits.Trips.Values){
  if(t.Id==0||incidents.ContainsKey(t.Id))continue;
  var rule=limits.Config.Tanks[t.Tank][t.Channel+(t.Warning?3:0)];
  incidents[t.Id]=new(t.Id,t.Tank,t.Channel,t.Since,t.Warning?"warning":"alarm",
   t.Side>0?"выше порога":"ниже порога",valid[(t.Tank,t.Channel)].Value,t.Side>0?rule.High:rule.Low);
 }
 journal.Reconcile(incidents,lostIds,now,changed?"settings":"clear");
}
async Task Poll(CancellationToken token){
 string? lastError=null;
 long nextReport=0;
 while(!token.IsCancellationRequested){
  try{
   var rows=await telemetry.Read(Now(),null,null,token);
   if(lastError!=null)Console.WriteLine("Telemetry restored");
   lastError=null;
   lock(gate){latest=rows;health="ok";
    foreach(var row in rows)if(row.Value!=null&&(!lastGood.HasValue||row.At>lastGood))lastGood=row.At;
    Sample();}
  }catch(Exception e)when(!token.IsCancellationRequested){
   var error=e.GetType().Name+" "+(e as Npgsql.PostgresException)?.SqlState;
   if(error!=lastError||Environment.TickCount64>=nextReport){
    Console.Error.WriteLine("Telemetry unavailable: "+error);
    lastError=error;
    nextReport=Environment.TickCount64+300000;
   }
   lock(gate){health="offline";latest=[];Sample();}
  }
  await Task.Delay(10000,token);
 }
}
using var poll=new Timer(_=>{lock(gate) Sample();},null,1000,1000);
app.Lifetime.ApplicationStarted.Register(()=>{_=Poll(app.Lifetime.ApplicationStopping);});
app.Use(async(ctx,next)=>{
 if(ctx.Request.Host.Host!="127.0.0.1"){ctx.Response.StatusCode=403;return;}
 if(ctx.Request.Method=="POST" && ctx.Request.Headers["X-Panel"]!="1"){ctx.Response.StatusCode=403;return;}
 ctx.Response.Headers.CacheControl="no-store";
 ctx.Response.Headers["X-Frame-Options"]="DENY";
 await next();
});
app.UseDefaultFiles();app.UseStaticFiles();app.UseRateLimiter();app.UseAuthentication();app.UseAuthorization();
app.MapGet("/api/state",(HttpContext c)=>{
 lock(gate)return Results.Ok(new {latest,health,lastGood,journalFailed=journal.Failed,faults=faults.Values.ToArray(),user=c.User.Identity?.Name,role=c.User.FindFirstValue(ClaimTypes.Role),state=new State(started,new(journal.Acks)),revision=limits.Config.Revision,trips=limits.Trips.Values.Where(x=>x.Id>0).ToArray()});
});
app.MapGet("/api/history",(long? at,long? from,int? before)=>{
 long end=at??Now();
 if(end<0||from<0||from>end||end-from>1900000)return Results.BadRequest();
 return journal.Read(end,from,before);
});
app.MapGet("/api/trends",async (int[] tank,long start,long end,int seconds,bool? compact,CancellationToken ct)=>{
 if(start<0||end<=start||end>Now()+60000||tank.Length is <1 or >14||tank.Any(n=>!Telemetry.Tanks.Contains(n))||
    seconds is not (0 or 60 or 300 or 900 or 1800 or 3600 or 21600 or 86400)||
    end-start>(seconds==0?172800000L:Math.Min(7776000000L,seconds*1000L*3000)))return Results.BadRequest();
 try{
  if(seconds==0&&compact==true)return Results.Ok(await telemetry.RawTrends(tank,start,end,ct));
  if(seconds==0)return Results.Ok(await telemetry.Read(end,start,null,ct,tank));
  return Results.Ok(await telemetry.Average(tank,start,end,seconds,ct));
 }catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
});
app.MapGet("/api/readings",async (long start,long end,int? tank,CancellationToken ct)=>{
 if(start<0||end<=start||end>Now()+60000||end-start>(tank==null?1900000L:86400000L)||(tank!=null&&!Telemetry.Tanks.Contains(tank.Value)))return Results.BadRequest();
 try{return Results.Ok(await telemetry.Read(end,start,tank,ct));}
 catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
});
app.MapGet("/api/limits",()=>{lock(gate)return Results.Ok(limits.Config);});
app.MapPost("/api/limits",(Edit edit,HttpContext c)=>{
 lock(gate){var result=limits.Apply(edit,c.User.Identity!.Name!);Sample(true);return result;}
}).RequireAuthorization(p=>p.RequireRole("operator","energy","engineer"));
app.MapPost("/api/login",async (Login login,HttpContext c)=>{
 var principal=accounts.LoginUser(login);
 if(principal==null)return Results.Unauthorized();
 await c.SignInAsync("panel",principal);
 return Results.Ok();
}).RequireRateLimiting("signin");
app.MapGet("/api/users",()=>accounts.List()).RequireAuthorization(p=>p.RequireRole("energy","engineer"));
app.MapPost("/api/users",(HttpContext c,UserEdit input)=>accounts.Edit(c.User,input)).RequireAuthorization(p=>p.RequireRole("energy","engineer"));
app.MapPost("/api/code",(HttpContext c,CodeEdit input)=>accounts.Change(c.User,input)).RequireAuthorization().RequireRateLimiting("signin");
app.MapPost("/api/logout",async (HttpContext c)=>await c.SignOutAsync("panel"));
app.MapPost("/api/ack",(Request r,HttpContext c)=>{
 
 if(r.Ids is not {Length:>0 and <=126}||r.Comment?.Length>250)return Results.BadRequest();
 lock(gate){
 if(r.Ids.Any(n=>!faultIds.ContainsValue(n)&&!limits.Trips.Values.Any(t=>t.Id==n&&n>0)))return Results.Conflict();
 if(health!="ok"||r.Start!=started||r.Ids.Any(journal.Acks.ContainsKey))return Results.Conflict();
 var ack=new Ack(c.User.Identity!.Name!,DateTimeOffset.UtcNow,r.Comment??"");
 if(!journal.Acknowledge(r.Ids.Distinct().ToArray(),ack))return Results.StatusCode(503);
 }
 return Results.Ok();
}).RequireAuthorization(p=>p.RequireRole("operator","energy","engineer"));
app.MapGet("/",()=>Results.Redirect("/preview.html"));
app.Run();
record State(long Start,Dictionary<int,Ack> Acks);
record Ack(string User,DateTimeOffset Time,string Comment);
record Request(long Start,int[] Ids,string? Comment);
record Login(string Name,string Pin);








