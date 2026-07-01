const { app, nativeImage } = require('electron');

app.whenReady().then(() => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHElEQVR42mP8z8AARgDxEBAAARgDxEBAAARgDwAAQ7QBCe3hPZ8AAAAASUVORK5CYII=';
  const img = nativeImage.createFromDataURL(dataUrl);
  
  console.log(`Image empty? ${img.isEmpty()}, size: ${JSON.stringify(img.getSize())}`);
  
  app.quit();
});
