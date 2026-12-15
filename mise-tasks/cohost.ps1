#MISE description="evc + dmi offline on one bus (src/cohost.mjs): DMI PNGs and traffic in --out"
#USAGE flag "--seconds <s>" default="20" help="Simulated run time"
#USAGE flag "--out <dir>" default="build/cohost" help="PNGs, traffic.tsv, traffic.txt"
#USAGE flag "--png-every-ms <ms>" default="1000" help="DMI PNG cadence"
#USAGE flag "--sim <script>" help="Sim peer statements 'ms:statement|...' on evc_sim"
#USAGE flag "--input <taps>" help="DMI taps 'ms:x:y[:hold];...' (640x480)"
#USAGE flag "--drive <ms:kmh>" help="Drive at kmh from ms on"
#USAGE flag "--rbc <phone>" help="Scripted RBC on rbc_<phone>"
#USAGE flag "--balise <m>" help="Linked balise group at odometer m (needs --drive)"
#USAGE flag "--clock <h:m:s>" help="Also send wall_clock_time"
#USAGE flag "--verbose" help="Print module debug output"
$env:SECONDS = $env:usage_seconds; $env:OUT = $env:usage_out; $env:PNG_EVERY_MS = $env:usage_png_every_ms
$env:SIM = $env:usage_sim; $env:INPUT = $env:usage_input; $env:DRIVE = $env:usage_drive
$env:RBC = $env:usage_rbc; $env:BALISE = $env:usage_balise; $env:CLOCK = $env:usage_clock
if ($env:usage_verbose -eq 'true') { $env:VERBOSE = '1' }
node src/cohost.mjs
exit $LASTEXITCODE
