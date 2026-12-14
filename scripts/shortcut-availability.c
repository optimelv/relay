// macOS accepts a shared hotkey registration even when an exclusive owner
// prevents delivery. Test exclusivity only for Relay's two fixed combinations.
// This process releases the key immediately. Electron owns the actual binding.
#include <Carbon/Carbon.h>
#include <string.h>

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  UInt32 modifiers = optionKey;
  if (strcmp(argv[1], "Alt+Command+R") == 0) modifiers |= cmdKey;
  else if (strcmp(argv[1], "Alt+R") != 0) return 2;

  EventHotKeyID id = { 'RlyQ', 1 };
  EventHotKeyRef key = NULL;
  OSStatus status = RegisterEventHotKey(kVK_ANSI_R, modifiers, id,
      GetApplicationEventTarget(), kEventHotKeyExclusive, &key);
  if (status != noErr) return 1;
  return UnregisterEventHotKey(key) == noErr ? 0 : 1;
}
