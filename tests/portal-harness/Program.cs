using System.Text.Json;
using Portal.Server.Services;
using Portal.Client.Models.Clm;
using Portal.Client.Services.Clm;

if (args[0] == "--events")
{
 try
 {
  using var input = JsonDocument.Parse(File.ReadAllText(args[1]));
  var context = new ClmPlaybackContext();
  var visits = new Dictionary<(string SessionId, string VisitId, string EntryId), ClmSlideVisit>();
  var seen = new HashSet<string>();
  foreach (var source in input.RootElement.EnumerateArray())
  {
   var mapped = ClmEventMapper.Map(source, context);
   if (!seen.Add(mapped.DedupKey) || !mapped.IsSlideVisitEvent) continue;
   var key = ClmSlideVisit.GetKey(mapped);
   if (!visits.TryGetValue(key, out var visit))
   {
    if (mapped.Type != "slide.enter") throw new FormatException("Progress/leave without slide.enter");
    visit = new ClmSlideVisit(mapped);
    visits.Add(key, visit);
   }
   visit.Apply(mapped);
  }
  Console.WriteLine(JsonSerializer.Serialize(new {accepted = true, events = seen.Count,
   visits = visits.Values.Select(v => JsonSerializer.Deserialize<JsonElement>(v.LogJson)).ToArray()}));
 }
 catch (Exception ex) {Console.Error.WriteLine(ex.Message);Environment.ExitCode = 2;}
 return;
}
var store = new ClmPackageStore();
try {
 using var input = File.OpenRead(args[0]);
 var session = await store.CreateAsync(input, "clm-studio-regression", args[2], CancellationToken.None);
 try {
  var entry=store.GetResource(session.SessionId,session.ResourceKey,session.EntryPoint)!;
  var root=Path.GetDirectoryName(Path.GetDirectoryName(entry))!;
  Directory.CreateDirectory(args[1]);
  foreach(var source in Directory.EnumerateFiles(root,"*",SearchOption.AllDirectories)) {
   var target=Path.Combine(args[1],Path.GetRelativePath(root,source));Directory.CreateDirectory(Path.GetDirectoryName(target)!);File.Copy(source,target,true);
  }
  File.WriteAllText(Path.Combine(args[1],"session.json"),JsonSerializer.Serialize(session));
  Console.WriteLine(JsonSerializer.Serialize(new{accepted=true,session.EntryPoint}));
 } finally {store.Remove(session.SessionId,session.ResourceKey);}
} catch(ClmPackageException ex) {Console.Error.WriteLine(ex.Code);Environment.ExitCode=2;}
