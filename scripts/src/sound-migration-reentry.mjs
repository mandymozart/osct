import { createHash } from "node:crypto";
import { plan, stable } from "./sound-migration-plan.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const equal = (a,b) => stable(a) === stable(b);
const schema = "candidate-387";

// Each authority is produced outside the incoming archive by the disposable transaction.
// The archive cannot grant an identity, supply an executable or attest its own history.
export function normalizeHistorical(bytes, authority) {
  const archive = JSON.parse(bytes);
  if (archive.format !== "osct-export" || archive.formatVersion !== 2 ||
      archive.experience !== archive.configuration?.experience?.id) throw Error("Unsupported archive envelope");
  const config = archive.configuration;
  const book = {...config, sources:archive.sources ?? []};
  const report = plan(book, authority?.proof);
  if (report.conflicts.length) throw Error(stable(report.conflicts));
  if (!authority || authority.archiveHash !== digest(bytes) || archive.experience !== authority.id ||
      !equal(report.changes, authority.approved.changes)) throw Error("Historical authority mismatch");
  // Placement paths use row IDs, not positions. Convert only typed placements enumerated by the normalizer.
  const rows = new Map();
  for (const [scope,list] of [["scenes",config.scenes],["entries",config.entries]]) {
    const byId = new Map((list ?? []).map(row=>[row.id,row]));
    if (byId.size !== (list ?? []).length) throw Error("Duplicate historical row");
    rows.set(scope,byId);
  }
  for (const change of report.changes) {
    const [scope,...parts] = change.path.slice(1).split("/").map(s=>s.replaceAll("~1","/").replaceAll("~0","~"));
    let obj = rows.has(scope) ? rows.get(scope).get(parts.shift()) : config[scope];
    const field = parts.pop();
    for (const key of parts) {
      if (!obj || !Object.hasOwn(obj,key)) throw Error("Unknown historical placement");
      obj=obj[key];
    }
    if (!obj || !Object.hasOwn(obj,field) || !equal(obj[field],change.before)) throw Error("Changed historical placement");
    obj[field]=change.after;
  }
  config.plugins = (config.plugins ?? []).filter(p=>!authority.approved.removeDeclarations.includes(p.id));
  config.version = {...config.version,schema};
  delete config.version.hash;
  const projectIds=new Set(authority.providers.filter(p=>p.owner.kind==="project").map(p=>p.id));
  const sources=book.sources.filter(source=>projectIds.has(source.id));
  if (archive.assetsBase != null && typeof archive.assetsBase!=="string") throw Error("Invalid archive assetsBase");
  return {configuration:config, assetsBase:(archive.assetsBase ?? "").replace(/\/+$/,""), files:archive.files, sources, providers:authority.providers};
}

// Candidate repository on a caller-supplied disposable SQLite connection. Each revision retains its
// original export bytes. A restore appends a revision and records which historical revision it restored.
export function reenter(db, id, request, authority) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const head = db.prepare("SELECT * FROM revisions WHERE book=? ORDER BY seq DESC LIMIT 1").get(id);
    let bytes=request.bytes, origin=null;
    if (request.kind==="restore" || request.kind==="revert") {
      const target=request.kind==="restore" ? request.revision : head?.seq;
      const row=db.prepare("SELECT * FROM revisions WHERE book=? AND seq=?").get(id,target);
      if (!row) throw Error("Unknown historical revision");
      const source=request.kind==="restore" ? row : db.prepare("SELECT * FROM revisions WHERE book=? AND seq<? ORDER BY seq DESC LIMIT 1").get(id,row.seq);
      if (!source) throw Error("No previous revision");
      bytes=Buffer.from(source.archive);
      origin=source.seq;
    } else if (request.kind!=="import") throw Error("Unknown re-entry operation");
    const content=normalizeHistorical(bytes,authority);
    if (content.configuration.experience.id!==id) throw Error("Wrong destination");
    if ((head?.seq ?? null)!==request.expectedHead) throw Error("Stale historical head");
    const payload=stable(content), input=digest(bytes);
    if (head?.payload!==payload || head.input!==input) {
      db.prepare("INSERT INTO revisions(book,kind,origin,input,archive,payload) VALUES(?,?,?,?,?,?)")
        .run(id,request.kind,origin,input,bytes,payload);
    }
    db.exec("COMMIT");
    return content;
  } catch(error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
/** A trusted per-side historical pin binds the original row to its contemporaneous provider inventory.
 * Return a transient copy for Reverts. Keep the before_json and after_json in the history table immutable. */
export function normalizeHistorySide(raw, pin, archiveBytes, authority) {
  if (!pin || pin.rowHash!==digest(raw) || pin.archiveHash!==digest(archiveBytes)) throw Error("Historical row evidence mismatch");
  normalizeHistorical(archiveBytes,authority);
  const archive=JSON.parse(archiveBytes), config=archive.configuration;
  const row=JSON.parse(raw);
  const {kind,ref}=pin;
  let prefix;
  const segment=id=>id.replaceAll("~","~0").replaceAll("/","~1");
  if (kind==="entity" && Object.hasOwn(config.entities,ref)) {
    config.entities[ref]=row; prefix="/entities/"+segment(ref)+"/";
  } else if (kind==="scene" && row.id===ref && config.scenes.some(scene=>scene.id===ref)) {
    config.scenes=config.scenes.map(scene=>scene.id===ref?row:scene); prefix="/scenes/"+segment(ref)+"/";
  } else if (kind==="target") {
    const matches=config.entries.filter(entry=>entry.target?.id===ref);
    if (matches.length!==1 || row.id!==ref) throw Error("Unknown historical target");
    matches[0].target=row; prefix="/entries/"+segment(matches[0].id)+"/target/";
  } else if ((kind==="experience" || kind==="logic") && row.id===archive.experience && ref===row.id) {
    config.experience=row; prefix="/experience/";
  } else throw Error("Unsupported historical row");
  const book={...config,sources:archive.sources};
  const proof={...authority.proof};
  proof.inventorySha256=plan(book,{declarations:proof.declarations}).inventorySha256;
  const report=plan(book,proof);
  if (report.conflicts.length) throw Error(stable(report.conflicts));
  const approved=new Map(authority.approved.changes.map(c=>[c.before.module,c.after]));
  for (const change of report.changes.filter(c=>c.path.startsWith(prefix))) {
    const expected=approved.get(change.before.module);
    if (!expected || expected.module!==change.after.module || !equal(expected.providerRef,change.after.providerRef) ||
        expected.compatProfile!==change.after.compatProfile) throw Error("Unapproved historical provider");
    const parts=change.path.slice(prefix.length).split("/").map(s=>s.replaceAll("~1","/").replaceAll("~0","~"));
    const field=parts.pop();
    let parent=row;
    for (const part of parts) parent=parent[part];
    parent[field]=change.after;
  }
  return row;
}
