# Reproducible VHS tape for Guarded K8s Healer real eval pass + dry-run HCL diff
# Run from repo root: vhs docs/assets/demo.tape

Output docs/assets/demo.gif

Require mise
Require bun

Set Shell "bash"
Set FontSize 13
Set Width 1220
Set Height 700
Set Padding 20
Set Theme "Dracula"
Set WindowBar Colorful
Set BorderRadius 10
Set Framerate 15
Set TypingSpeed 40ms

Hide
Type "export PS1='$ '"
Enter
Type "clear"
Enter
Show

Sleep 500ms
Type "mise run evals -- --category=remediation-guardrails"
Enter
Sleep 4500ms

Type "clear"
Enter
Sleep 300ms
Type "mise run evals"
Enter
Sleep 4500ms
