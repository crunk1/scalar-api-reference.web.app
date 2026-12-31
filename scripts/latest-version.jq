# Input: the npm registry document for the package. Argument: $days.
# Output: the newest stable release that is at least $days old, still published,
# not deprecated, and no newer than the "latest" dist-tag.
#
# The minimum age is a cooldown: a compromised or broken release is usually
# pulled within hours, so waiting keeps it from ever being deployed unattended.

def parts: split(".") | map(tonumber);

(."dist-tags".latest | parts) as $latest
| (now - $days * 86400) as $cutoff
| .time as $time
| [
    .versions[]
    | select(.version | test("^[0-9]+\\.[0-9]+\\.[0-9]+$"))
    | select(.deprecated | not)
    | select((.version | parts) <= $latest)
    | select(($time[.version] | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) <= $cutoff)
    | .version
  ]
| max_by(parts) // empty
