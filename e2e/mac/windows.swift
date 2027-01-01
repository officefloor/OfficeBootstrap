// Lists the windows open on a Mac, needing no permission. Used by setup.py.
import CoreGraphics
let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
for w in all where (w["kCGWindowLayer"] as! Int) < 20 {
  let b = w["kCGWindowBounds"] as! [String: Any]
  print(w["kCGWindowOwnerName"] ?? "?", "|", w["kCGWindowName"] ?? "", "| layer", w["kCGWindowLayer"]!, "| shown", w["kCGWindowIsOnscreen"] ?? 0, "|", b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!)
}
