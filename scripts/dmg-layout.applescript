on run arguments
  -- A second volume named Relay may already be open. HFS text paths
  -- can alias that disk, so match this build's private mount URL.
  set mountURL to item 1 of arguments
  tell application "Finder"
    set installerFolder to first disk whose URL is mountURL
    if (get URL of installerFolder) is not mountURL then error "Unexpected Relay installer volume."
    open installerFolder
    tell installerFolder
      set current view of container window to icon view
      set toolbar visible of container window to false
      set statusbar visible of container window to false
      set bounds of container window to {140, 120, 844, 596}
      set viewOptions to icon view options of container window
      set arrangement of viewOptions to not arranged
      set icon size of viewOptions to 128
      set text size of viewOptions to 13
      set label position of viewOptions to bottom
      set shows item info of viewOptions to false
      set background picture of viewOptions to file ".background:installer.tiff"
      set position of item "Relay.app" to {190, 201}
      set position of item "Applications" to {514, 201}
    end tell
    update installerFolder without registering applications
    delay 2
    close container window of installerFolder
  end tell
end run
