# Turns text into outlines with Windows' own fonts. Reads JSON from stdin, writes JSON.
# { "list": "query" } lists fonts. { "texts": [{ text, font, bold, italic, thicken }] } gives, for each text,
# contours drawn so that a capital H is 100 units high, with Y up and the baseline at 0.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationCore, WindowsBase, PresentationFramework
$reader = New-Object IO.StreamReader ([Console]::OpenStandardInput()), ([Text.Encoding]::UTF8)
$in = $reader.ReadToEnd() | ConvertFrom-Json
$out = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), (New-Object Text.UTF8Encoding $false)
$inv = [Globalization.CultureInfo]::InvariantCulture
$abs = [Windows.Media.ToleranceType]::Absolute
$names = @{}
foreach ($f in [Windows.Media.Fonts]::SystemFontFamilies) { foreach ($n in $f.FamilyNames.Values) { $names[$n.ToLowerInvariant()] = @($n, $f) } }

if ($null -ne $in.list) {
  $q = ([string]$in.list).ToLowerInvariant()
  $hits = @($names.Values | ForEach-Object { $_[0] } | Where-Object { $_.ToLowerInvariant().Contains($q) } | Sort-Object -Unique)
  $out.Write((ConvertTo-Json -Compress @{ fonts = $hits })); $out.Flush(); exit
}
function Get-Outline($text, $face, $em) {
  $ft = New-Object Windows.Media.FormattedText $text, $inv, ([Windows.FlowDirection]::LeftToRight), $face, $em, ([Windows.Media.Brushes]::Black), 1.0
  $g = $ft.BuildGeometry((New-Object Windows.Point 0, (-$ft.Baseline)))
  if ($g.IsEmpty()) { throw "nothing to draw in: $text" }
  $g
}
function Out-Point($p) { "[" + $p.X.ToString("0.####", $inv) + "," + (-$p.Y).ToString("0.####", $inv) + "]" }
$all = foreach ($t in $in.texts) {
  $family = $names[([string]$t.font).ToLowerInvariant()]
  if (-not $family) { $out.Write((ConvertTo-Json -Compress @{ error = "font not installed: $($t.font)" })); $out.Flush(); exit }
  $style = if ($t.italic) { [Windows.FontStyles]::Italic } else { [Windows.FontStyles]::Normal }
  $weight = if ($t.bold) { [Windows.FontWeights]::Bold } else { [Windows.FontWeights]::Normal }
  $face = New-Object Windows.Media.Typeface $family[1], $style, $weight, ([Windows.FontStretches]::Normal)
  $em = 100 * 100 / (Get-Outline "H" $face 100).Bounds.Height
  $g = Get-Outline ([string]$t.text) $face $em
  if ($t.thicken -gt 0) {
    $pen = New-Object Windows.Media.Pen ([Windows.Media.Brushes]::Black), ([double]$t.thicken); $pen.LineJoin = "Round"
    $g = [Windows.Media.Geometry]::Combine($g, $g.GetWidenedPathGeometry($pen, 0.02, $abs), "Union", $null, 0.02, $abs)
  }
  $g = $g.GetOutlinedPathGeometry(0.02, $abs)   # joins letters that touch
  $contours = foreach ($f in $g.Figures) {
    $cur = $f.StartPoint
    $segs = foreach ($s in $f.Segments) {
      $kind = $s.GetType().Name
      $pts = switch -Wildcard ($kind) {
        "Poly*" { $s.Points } "LineSegment" { , $s.Point } "BezierSegment" { $s.Point1, $s.Point2, $s.Point3 } "QuadraticBezierSegment" { $s.Point1, $s.Point2 }
        default { throw "unexpected segment $kind" } }
      $pts = @($pts)
      if ($kind -like "*Quadratic*") {
        for ($i = 0; $i -lt $pts.Count; $i += 2) { $q = $pts[$i]; $z = $pts[$i + 1]
          $a = New-Object Windows.Point (($cur.X + 2 * $q.X) / 3), (($cur.Y + 2 * $q.Y) / 3); $b = New-Object Windows.Point (($z.X + 2 * $q.X) / 3), (($z.Y + 2 * $q.Y) / 3)
          "[" + (Out-Point $a) + "," + (Out-Point $b) + "," + (Out-Point $z) + "]"; $cur = $z }
      } elseif ($kind -like "*Bezier*") {
        for ($i = 0; $i -lt $pts.Count; $i += 3) { "[" + (Out-Point $pts[$i]) + "," + (Out-Point $pts[$i + 1]) + "," + (Out-Point $pts[$i + 2]) + "]"; $cur = $pts[$i + 2] }
      } else { foreach ($z in $pts) { "[" + (Out-Point $z) + "]"; $cur = $z } }
    }
    '{"start":' + (Out-Point $f.StartPoint) + ',"segs":[' + (@($segs) -join ",") + "]}"
  }
  "[" + (@($contours) -join ",") + "]"
}
$out.Write('{"texts":[' + (@($all) -join ",") + "]}"); $out.Flush()
