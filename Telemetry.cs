using Npgsql;

record Reading(int Tank,int Channel,long At,double? Value,int? Error);
sealed class Telemetry : IAsyncDisposable {
 public static readonly int[] Tanks=[1,2,3,7,8,9,19,20,21,22,23,24,26,27];
 static readonly Dictionary<string,(int Tank,int Channel)> Channels=Tanks
  .SelectMany(n=>new[]{$"TE-{n:00}-H",$"TE-{n:00}-L",$"LE-{n:00}"}.Select((code,i)=>(code,n,i)))
  .ToDictionary(x=>x.code,x=>(x.n,x.i));
 readonly NpgsqlDataSource pool;
 static bool IsLocalDatabase(string host) =>
  host is "127.0.0.1" or "localhost" or "::1" ||
  (host == "192.168.1.10" && System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces()
   .Any(n => n.OperationalStatus == System.Net.NetworkInformation.OperationalStatus.Up &&
    n.GetIPProperties().UnicastAddresses.Any(a => a.Address.ToString() == host)));

 public Telemetry(){
  var cs=new NpgsqlConnectionStringBuilder{
   Host=Environment.GetEnvironmentVariable("ENCAPS_PG_HOST")??"ads40.ru",
   Port=int.Parse(Environment.GetEnvironmentVariable("ENCAPS_PG_PORT")??"5432"),
   Database=Environment.GetEnvironmentVariable("ENCAPS_PG_DATABASE")??"bms_test",
   Username=Environment.GetEnvironmentVariable("ENCAPS_PG_USER")??throw new InvalidOperationException("ENCAPS_PG_USER missing"),
   Password=Environment.GetEnvironmentVariable("ENCAPS_PG_PASSWORD")??throw new InvalidOperationException("ENCAPS_PG_PASSWORD missing"),
   SslMode=SslMode.Require,ApplicationName="EncapsReadOnly",
   Options="-c default_transaction_read_only=on -c statement_timeout=10000",
   MaxPoolSize=4,Timeout=12,CommandTimeout=12,Timezone="Europe/Moscow"
  };
  cs.SslMode=(Environment.GetEnvironmentVariable("ENCAPS_PG_SSL")??"require").ToLowerInvariant() switch {
   "disable" when IsLocalDatabase(cs.Host)=>SslMode.Disable,
   "verifyfull"=>SslMode.VerifyFull,
   "require"=>SslMode.Require,
   _=>throw new InvalidOperationException("Invalid ENCAPS_PG_SSL or non-local database host for disable")
  };
  pool=NpgsqlDataSource.Create(cs.ConnectionString);
 }
 const string Latest="""
 SELECT c.code,r.dt,r.value,r.error,r.error_code
 FROM unnest(@codes::text[]) c(code)
 CROSS JOIN LATERAL (
 SELECT dt,value,error,error_code FROM aleksin_3.sensor_readings
 WHERE sensor_code=c.code AND dt<=@end
 ORDER BY dt DESC LIMIT 1) r
 """;
 const string Series="""
 SELECT sensor_code,dt,value,error,error_code FROM aleksin_3.sensor_readings
 WHERE sensor_code=ANY(@codes) AND dt>=@start AND dt<=@end ORDER BY dt
 """;
 // One ordered array per channel. Time offsets fit in Int32 for the two-day raw window.
 public async Task<List<object>> RawTrends(int[] tanks,long start,long end,CancellationToken ct){
  await using var db=await pool.OpenConnectionAsync(ct);
  await using var check=new NpgsqlCommand("SELECT current_setting('transaction_read_only')",db);
  if((string?)await check.ExecuteScalarAsync(ct)!="on")throw new InvalidOperationException("Read-only check failed");
  const string sql="""
   SELECT sensor_code,
    array_agg(floor(extract(epoch from dt)*1000-extract(epoch from @start::timestamp)*1000)::integer ORDER BY dt),
    array_agg(CASE WHEN error IS FALSE AND value BETWEEN -1e20 AND 1e20 THEN value END ORDER BY dt)
   FROM aleksin_3.sensor_readings
   WHERE sensor_code=ANY(@codes) AND dt>=@start AND dt<=@end
   GROUP BY sensor_code
   """;
  await using var cmd=new NpgsqlCommand(sql,db);
  cmd.Parameters.AddWithValue("codes",Channels.Where(x=>tanks.Contains(x.Value.Tank)).Select(x=>x.Key).ToArray());
  cmd.Parameters.AddWithValue("start",DbTime(start));
  cmd.Parameters.AddWithValue("end",DbTime(end));
  await using var reader=await cmd.ExecuteReaderAsync(ct);
  var rows=new List<object>();
  while(await reader.ReadAsync(ct)){
   var (tank,channel)=Channels[reader.GetString(0)];
   rows.Add(new {tank,channel,offsets=reader.GetFieldValue<int[]>(1),values=reader.GetFieldValue<double?[]>(2)});
  }
  return rows;
 }
 const string Averages="""
 SELECT sensor_code, floor(extract(epoch from (dt-@start))/@seconds)::bigint AS bucket,
        avg(value),count(*)
 FROM aleksin_3.sensor_readings
 WHERE sensor_code=ANY(@codes) AND dt>=@start AND dt<@end
 AND error IS FALSE AND value BETWEEN -1e20 AND 1e20
 GROUP BY sensor_code,bucket ORDER BY bucket
 """;
 public async Task<List<object>> Average(int[] tanks,long start,long end,int seconds,CancellationToken ct){
  await using var db=await pool.OpenConnectionAsync(ct);
  await using var check=new NpgsqlCommand("SELECT current_setting('transaction_read_only')",db);
  if((string?)await check.ExecuteScalarAsync(ct)!="on")throw new InvalidOperationException("Read-only check failed");
  await using var cmd=new NpgsqlCommand(Averages,db);
  cmd.Parameters.AddWithValue("codes",Channels.Where(x=>tanks.Contains(x.Value.Tank)).Select(x=>x.Key).ToArray());
  cmd.Parameters.AddWithValue("start",DbTime(start));
  cmd.Parameters.AddWithValue("end",DbTime(end));
  cmd.Parameters.AddWithValue("seconds",seconds);
  await using var reader=await cmd.ExecuteReaderAsync(ct);
  var rows=new List<object>();
  while(await reader.ReadAsync(ct)){
   var (tank,channel)=Channels[reader.GetString(0)];
   rows.Add(new {tank,channel,at=start+reader.GetInt64(1)*seconds*1000L,value=reader.GetDouble(2),count=reader.GetInt64(3)});
  }
  return rows;
 }
 static DateTime DbTime(long ms)=>DateTimeOffset.FromUnixTimeMilliseconds(ms).ToOffset(TimeSpan.FromHours(3)).DateTime;
 public async Task<List<Reading>> Read(long end,long? start,int? tank,CancellationToken ct,int[]? tanks=null){
  await using var db=await pool.OpenConnectionAsync(ct);
  await using var check=new NpgsqlCommand("SELECT current_setting('transaction_read_only')",db);
  if((string?)await check.ExecuteScalarAsync(ct)!="on")throw new InvalidOperationException("Read-only check failed");
  await using var cmd=new NpgsqlCommand(start==null?Latest:Series,db);
  cmd.Parameters.AddWithValue("codes",Channels.Where(x=>tanks!=null?tanks.Contains(x.Value.Tank):tank==null||x.Value.Tank==tank).Select(x=>x.Key).ToArray());
  cmd.Parameters.AddWithValue("end",DbTime(end));
  if(start!=null)cmd.Parameters.AddWithValue("start",DbTime(start.Value));
  await using var reader=await cmd.ExecuteReaderAsync(ct);
  var result=new List<Reading>();
  while(await reader.ReadAsync(ct)){
   var (n,i)=Channels[reader.GetString(0)];
   long at=new DateTimeOffset(reader.GetDateTime(1),TimeSpan.FromHours(3)).ToUnixTimeMilliseconds();
   var v=reader.IsDBNull(2)?double.NaN:reader.GetDouble(2);
   bool bad=reader.IsDBNull(3)||reader.GetBoolean(3)||!double.IsFinite(v)||Math.Abs(v)>1e20;
   result.Add(new(n,i,at,bad?null:v,bad?(reader.IsDBNull(4)?-1:reader.GetInt32(4)):null));
  }
  return result;
 }
 public ValueTask DisposeAsync()=>pool.DisposeAsync();
}




