using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;

record Member(string Login,string FullName,string Role,string Hash,bool Enabled,bool Reset,Guid Version,DateTimeOffset? Last=null);
record UserEdit(string Login,string FullName,string Role,string? Pin,bool Enabled,bool Reset,Guid? Version);
record CodeEdit(string Current,string Pin);
record Audit(DateTimeOffset At,string Actor,string Action,string Subject);
record DirectoryData(List<Member> Users,List<Audit> Audit);

sealed class Accounts {
 readonly PasswordHasher<string> hasher=new();
 readonly string file;
 readonly object mutex=new();
 DirectoryData data;
 public Accounts(string dir,string oldHash){
  file=Path.Combine(dir,"accounts.json");
  if(File.Exists(file)){data=JsonSerializer.Deserialize<DirectoryData>(File.ReadAllText(file))!;return;}
  var code=RandomNumberGenerator.GetInt32(10000000,100000000).ToString();
  data=new([new("operator","Оператор","operator",oldHash,true,false,Guid.NewGuid()),
    new("admin","Наладчик","engineer",hasher.HashPassword("admin",code),true,true,Guid.NewGuid())],[]);
  File.WriteAllText(Path.Combine(dir,"initial-admin.txt"),"admin"+Environment.NewLine+code);
  Save(data.Users,"system","Создание учётных записей","admin, operator");
 }
 void Save(List<Member> users,string actor,string action,string login){
  var next=new DirectoryData(users,[new(DateTimeOffset.UtcNow,actor,action,login),..data.Audit.Take(499)]);
  File.WriteAllText(file+".tmp",JsonSerializer.Serialize(next));
  File.Move(file+".tmp",file,true);data=next;
 }
 bool Correct(Member u,string? pin)=>pin is {Length:>0 and <=32}&&hasher.VerifyHashedPassword(u.Login,u.Hash,pin)!=PasswordVerificationResult.Failed;
 static bool Valid(string? pin)=>pin!=null&&Regex.IsMatch(pin,@"\A[0-9]{6,12}\z");
 Member? Current(ClaimsPrincipal p)=>data.Users.Find(x=>x.Enabled&&x.Login==p.Identity?.Name&&x.Version.ToString()==p.FindFirstValue("version"));
 public bool Active(ClaimsPrincipal p){lock(mutex)return Current(p)!=null;}
 static ClaimsPrincipal Ticket(Member m)=>new(new ClaimsIdentity(new[]{new Claim(ClaimTypes.Name,m.Login),new Claim(ClaimTypes.Role,m.Reset?"reset":m.Role),new Claim("version",m.Version.ToString())},"panel"));
 public ClaimsPrincipal? LoginUser(Login input){
  lock(mutex){
   var login=input.Name?.Trim().ToLowerInvariant();
   var m=data.Users.Find(x=>x.Login==login);
   if(!Correct(m??data.Users[0],input.Pin)||m is not {Enabled:true})return null;
   Save(data.Users.Select(x=>x==m?x with{Last=DateTimeOffset.UtcNow}:x).ToList(),m.Login,"Вход",m.Login);
   return Ticket(m);
  }
 }
 public IResult List(){
  lock(mutex)return Results.Ok(new{users=data.Users.Select(m=>new{m.Login,m.FullName,m.Role,m.Enabled,m.Reset,m.Version,m.Last}).ToArray(),data.Audit});
 }
 public IResult Edit(ClaimsPrincipal p,UserEdit e){
  lock(mutex){
   var actor=Current(p);
   if(actor is not {Reset:false,Role:"engineer" or "energy"})return Results.Forbid();
   var login=e.Login?.Trim().ToLowerInvariant();
   if(login==null||!Regex.IsMatch(login,@"\A[a-zа-яё0-9._-]{2,36}\z")||string.IsNullOrWhiteSpace(e.FullName)||e.FullName.Length>90||
      e.Role is not ("operator" or "viewer" or "engineer" or "energy"))return Results.BadRequest();
   var old=data.Users.Find(x=>x.Login==login);
   if(old?.Version!=e.Version)return Results.Conflict();
   if(actor.Role!="engineer"&&(old?.Role=="engineer"||e.Role=="engineer"))return Results.Forbid();
   if(actor.Login==login&&(!e.Enabled||actor.Role!=e.Role||!string.IsNullOrEmpty(e.Pin)||e.Reset))return Results.Forbid();
   bool change=!string.IsNullOrEmpty(e.Pin);
   if((old==null||change)&&!Valid(e.Pin))return Results.BadRequest();
   var m=new Member(login,e.FullName.Trim(),e.Role,change?hasher.HashPassword(login,e.Pin!):old!.Hash,e.Enabled,e.Reset,Guid.NewGuid(),old?.Last);
   var users=data.Users.Where(x=>x.Login!=login).Append(m).ToList();
   if(!users.Any(x=>x.Enabled&&x.Role=="engineer"))return Results.Conflict();
   string desc=old==null?"Создание":change?"Смена кода":"Изменение";
   Save(users,actor.Login,desc+" · "+m.Role+(m.Enabled?"":" · отключён"),login);
   return Results.Ok();
  }
 }
 public IResult Change(ClaimsPrincipal p,CodeEdit e){
  lock(mutex){
   var m=Current(p);
   if(m==null||!Correct(m,e.Current))return Results.Unauthorized();
   if(!Valid(e.Pin)||e.Pin==e.Current)return Results.BadRequest();
   var next=m with{Hash=hasher.HashPassword(m.Login,e.Pin),Reset=false,Version=Guid.NewGuid()};
   Save(data.Users.Select(x=>x==m?next:x).ToList(),m.Login,"Смена своего кода",m.Login);
   return Results.Ok();
  }
 }
}
