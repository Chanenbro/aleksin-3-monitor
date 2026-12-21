using System.Text.Json;

record Limit(bool Enabled,decimal? Low,decimal? High,int Delay,decimal Hysteresis)
{
 public bool Valid(int k){
  if(Delay<0 || Hysteresis<0 || (Enabled && (Low==null||High==null)))return false;
  if(k==2 && (Low is <0 or >100 || High is <0 or >100))return false;
  if(Low is decimal l && High is decimal h)
    return l<h && (double)Hysteresis<((double)h-(double)l)/2;
  return true;
 }
}
record Edit(int Revision,int Source,int[] Targets,Limit[] Rules);
record Change(int Tank,int Source,string User,DateTimeOffset Time,Limit[] Before,Limit[] After);
record Config(int Revision,Dictionary<int,Limit[]> Tanks,List<Change> History);
record Trip(int Tank,int Channel,int Side,long Since,int Id,bool Warning);
class Limits(string dir){
 readonly string file=Path.Combine(dir,"thresholds.json");
 public Config Config {get;private set;}=new(0,new(),new());
 public Dictionary<(int,int),Trip> Trips=new();
 static readonly Limit[] Blank=Enumerable.Repeat(new Limit(false,null,null,0,0),6).ToArray();
  // Alarm channels 0..2 retain their legacy positions. Warnings use 3..5.
 static Limit[] Expand(Limit[] rows)=>rows.Length==3?[..rows,..Blank.Skip(3)]:rows;
 public void Load(){
  if(!File.Exists(file))return;
  var saved=JsonSerializer.Deserialize<Config>(File.ReadAllText(file))!;
  Config=new(saved.Revision,saved.Tanks.ToDictionary(p=>p.Key,p=>Expand(p.Value)),
   saved.History.Select(c=>c with {Before=Expand(c.Before),After=Expand(c.After)}).ToList());
 }
 static bool Nested(Limit alarm,Limit warning)=>!alarm.Enabled||!warning.Enabled||
  (alarm.Low<warning.Low&&alarm.High>warning.High);
 public IResult Apply(Edit edit,string user){
  if(edit.Revision!=Config.Revision)return Results.Conflict();
  if(edit.Source is <1 or >27 || edit.Targets is not {Length:>0 and <=27} ||
   !edit.Targets.Contains(edit.Source)|| edit.Targets.Any(n=>n<1||n>27) ||
   edit.Rules is not {Length:6} ||edit.Rules.Where((r,i)=>r==null||!r.Valid(i%3)).Any() || Enumerable.Range(0,3).Any(i=>!Nested(edit.Rules[i],edit.Rules[i+3])))return Results.BadRequest();
  var next=new Config(Config.Revision+1,new(Config.Tanks),new(Config.History));
  var now=DateTimeOffset.UtcNow;
  foreach(int n in edit.Targets.Distinct()){
   var old=Config.Tanks.GetValueOrDefault(n,Blank);
   if(old.SequenceEqual(edit.Rules))continue;
   next.History.Add(new(n,edit.Source,user,now,old,edit.Rules));
   next.Tanks[n]=edit.Rules;
  }
  if(next.History.Count==Config.History.Count)return Results.Ok();
  File.WriteAllText(file+".tmp",JsonSerializer.Serialize(next));File.Move(file+".tmp",file,true);
  foreach(var c in next.History.Skip(Config.History.Count))
   for(int i=0;i<6;i++)if(c.Before[i]!=c.After[i])Trips.Remove((c.Tank,i));
  Config=next;
  return Results.Ok();
 }
 public void Tick(long time,Dictionary<(int,int),Reading> readings,Func<int> allocate){
  foreach(var (n,rules) in Config.Tanks){
   for(int i=0;i<6;i++){
    var reading=readings.GetValueOrDefault((n,i%3));
    Evaluate(n,i,rules[i],reading?.Value is double v?(decimal)v:null,time,allocate);
   }
  }
 }
 public void Evaluate(int n,int i,Limit r,decimal? reading,long time,Func<int> allocate){
  var key=(n,i);
  if(!r.Enabled||reading==null){Trips.Remove(key);return;}
  var prev=Trips.GetValueOrDefault(key);
  int side=reading>r.High?1:reading<r.Low?-1:0;
  if(side==0 && prev is {Id:>0} && (prev.Side==1?reading>r.High-r.Hysteresis:reading<r.Low+r.Hysteresis))side=prev.Side;
  if(side==0){Trips.Remove(key);return;}
  var trip=prev?.Side==side?prev:new Trip(n,i%3,side,time,0,i>=3);
  if(trip.Id==0 && time-trip.Since>=r.Delay*1000L)trip=trip with{Id=allocate(),Since=time};
  Trips[key]=trip;
 }
}


