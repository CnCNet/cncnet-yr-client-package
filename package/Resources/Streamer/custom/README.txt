Put your own overlay files in this folder. Client updates never change it.

Don't edit the files in Resources\Streamer itself, because updates replace them. Copy them here
instead.

Custom styles
  Add a .css file here, for example my.css, then add css=custom/my.css to the overlay address
  (setup.html has a box for this). It loads after the overlay's own styles, so it can override
  anything. Each theme's colours, fonts and sizes are CSS variables on .t-glass, .t-allied,
  .t-soviet and .t-yuri. For example:
      .t-allied { --money: #ffffff; --font: "Arial", sans-serif; }

Custom overlays
  Copy ..\example-overlay.html here and edit it, or start from scratch. The overlay gets its data
  from ws://127.0.0.1:7531/, and every message is described in ..\feed-reference.md. Cameos are at
  http://127.0.0.1:7531/cameo/<ID>.png.
  In OBS, use the file:/// address and leave "Local file" unticked.
