using Microsoft.Data.Sqlite;
using System.Text.Json;

record Incident(int Id,int Tank,int Channel,long Since,string Type,string Reason,double? Value,decimal? Threshold);
record HistoryRow(Incident Event,long? Ended,string? EndReason,Ack? Ack);

sealed class Journal : IDisposable
{
    readonly SqliteConnection writer;
    readonly string connection;
    readonly HashSet<int> open = new();
    public readonly Dictionary<int,Ack> Acks = new();
    public bool Failed {get; private set;}
    public int LastId {get;}
    public long First {get;}

    public Journal(string dir,long now,int legacyId)
    {
        connection=new SqliteConnectionStringBuilder {DataSource=Path.Combine(dir,"journal.db"),DefaultTimeout=3}.ToString();
        writer=new SqliteConnection(connection);
        writer.Open();
        using var cmd=writer.CreateCommand();
        cmd.CommandText="""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS metadata (first INTEGER NOT NULL);
            INSERT INTO metadata SELECT $now WHERE NOT EXISTS (SELECT 1 FROM metadata);
            CREATE TABLE IF NOT EXISTS events (
              id INTEGER PRIMARY KEY, started INTEGER NOT NULL, payload TEXT NOT NULL,
              ended INTEGER, reason TEXT, ack TEXT);
            CREATE INDEX IF NOT EXISTS event_start ON events(started);
            CREATE INDEX IF NOT EXISTS event_end ON events(ended);
            UPDATE events SET ended=$now,reason='restart' WHERE ended IS NULL;
            """;
        cmd.Parameters.AddWithValue("$now",now);
        cmd.ExecuteNonQuery();
        cmd.CommandText="SELECT first FROM metadata";
        First=(long)cmd.ExecuteScalar()!;
        cmd.CommandText="SELECT COALESCE(MAX(id),0) FROM events";
        LastId=Math.Max(legacyId,Convert.ToInt32(cmd.ExecuteScalar()));
    }

    // Only transitions and acknowledgements write to disk. Called under the sampling lock.
    public void Reconcile(Dictionary<int,Incident> current,HashSet<int> lostIds,long now,string reason)
    {
        if(open.Count==current.Count && open.SetEquals(current.Keys))return;
        try {
            using var tx=writer.BeginTransaction();
            using var cmd=writer.CreateCommand();
            cmd.Transaction=tx;
            foreach(var id in open){
                if(current.ContainsKey(id))continue;
                cmd.CommandText="UPDATE events SET ended=$now,reason=$reason WHERE id=$id";
                cmd.Parameters.Clear();
                cmd.Parameters.AddWithValue("$id",id);
                cmd.Parameters.AddWithValue("$now",now);
                cmd.Parameters.AddWithValue("$reason",lostIds.Contains(id)?"lost":reason);
                cmd.ExecuteNonQuery();
            }
            foreach(var (id,item) in current){
                if(open.Contains(id))continue;
                cmd.CommandText="INSERT INTO events(id,started,payload) VALUES($id,$start,$payload)";
                cmd.Parameters.Clear();
                cmd.Parameters.AddWithValue("$id",id);
                cmd.Parameters.AddWithValue("$start",item.Since);
                cmd.Parameters.AddWithValue("$payload",JsonSerializer.Serialize(item));
                cmd.ExecuteNonQuery();
            }
            tx.Commit();
            foreach(var id in open)if(!current.ContainsKey(id))Acks.Remove(id);
            open.Clear();
            open.UnionWith(current.Keys);
            Failed=false;
        }catch(SqliteException ex){Report(ex);}
    }

    void Report(SqliteException ex){
        if(!Failed)Console.Error.WriteLine("Journal unavailable: "+ex.SqliteErrorCode);
        Failed=true;
    }

    public bool Acknowledge(int[] ids,Ack ack)
    {
        try {
            using var tx=writer.BeginTransaction();
            using var cmd=writer.CreateCommand();
            cmd.Transaction=tx;
            cmd.CommandText="UPDATE events SET ack=$ack WHERE id=$id AND ended IS NULL AND ack IS NULL";
            cmd.Parameters.AddWithValue("$ack",JsonSerializer.Serialize(ack));
            var key=cmd.Parameters.Add("$id",SqliteType.Integer);
            foreach(var id in ids){
                key.Value=id;
                if(cmd.ExecuteNonQuery()!=1)return false;
            }
            tx.Commit();
            foreach(var id in ids)Acks[id]=ack;
            Failed=false;
            return true;
        }catch(SqliteException ex){Report(ex);return false;}
    }

    public IResult Read(long at,long? from,int? before)
    {
        // A separate WAL reader keeps browsing outside the sampling lock.
        using var db=new SqliteConnection(connection);
        db.Open();
        using var cmd=db.CreateCommand();
        int limit=from.HasValue?2000:50;
        cmd.CommandText="""
            SELECT payload,ended,reason,ack FROM events
            WHERE started<=$at AND id<$before
            """ + (from.HasValue?" AND (ended IS NULL OR ended>$from)":"") +
            " ORDER BY id DESC LIMIT $take";
        cmd.Parameters.AddWithValue("$at",at);
        cmd.Parameters.AddWithValue("$before",before??int.MaxValue);
        cmd.Parameters.AddWithValue("$take",limit+1);
        if(from.HasValue)cmd.Parameters.AddWithValue("$from",from.Value);
        using var reader=cmd.ExecuteReader();
        var rows=new List<HistoryRow>();
        while(reader.Read()){
            if(rows.Count==limit)return Results.Ok(new {first=First,rows,more=true});
            var item=JsonSerializer.Deserialize<Incident>(reader.GetString(0))!;
            long? ended=reader.IsDBNull(1)?null:reader.GetInt64(1);
            Ack? ack=reader.IsDBNull(3)?null:JsonSerializer.Deserialize<Ack>(reader.GetString(3));
            rows.Add(new(item,ended,reader.IsDBNull(2)?null:reader.GetString(2),ack));
        }
        return Results.Ok(new {first=First,rows,more=false});
    }
    public void Dispose()=>writer.Dispose();
}
