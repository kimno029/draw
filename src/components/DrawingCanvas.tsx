import { useRef, useEffect, useState, useCallback } from 'react'
import './DrawingCanvas.css'

type Tool = 'brush' | 'picker'

function DrawingCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cartoonCanvasRef = useRef<HTMLCanvasElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const backgroundImageRef = useRef<HTMLImageElement>(null)
  const [isDrawing, setIsDrawing] = useState(false)
  const [color, setColor] = useState('#000000')
  const [brushSize, setBrushSize] = useState(5)
  const [backgroundImage, setBackgroundImage] = useState<string | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [tool, setTool] = useState<Tool>('brush')
  const [showCartoonLayer, setShowCartoonLayer] = useState(true)
  const [isProcessingCartoon, setIsProcessingCartoon] = useState(false)
  const [cartoonDetail, setCartoonDetail] = useState(50) // 0-100 scale
  const lastPos = useRef<{ x: number; y: number } | null>(null)
  const history = useRef<ImageData[]>([])
  const historyIndex = useRef(-1)

  // Cartoon effect processing functions
  const applyCartoonEffect = useCallback((
    sourceCanvas: HTMLCanvasElement,
    targetCanvas: HTMLCanvasElement,
    detail: number // 0-100 scale
  ) => {
    const ctx = targetCanvas.getContext('2d')
    if (!ctx) return

    targetCanvas.width = sourceCanvas.width
    targetCanvas.height = sourceCanvas.height

    // Draw source to target first
    ctx.drawImage(sourceCanvas, 0, 0)

    const imageData = ctx.getImageData(0, 0, targetCanvas.width, targetCanvas.height)
    const data = imageData.data
    const width = targetCanvas.width
    const height = targetCanvas.height

    // Map detail (0-100) to parameters:
    // - Color levels: 3 (very flat) to 16 (detailed)
    // - Edge threshold: 60 (few edges) to 15 (many edges)
    // - Edge darkness: 150 (strong outlines) to 50 (subtle outlines)
    // - Color boost: 1.4 (vibrant) to 1.1 (subtle)
    const colorLevels = Math.round(3 + (detail / 100) * 13)
    const edgeThreshold = Math.round(60 - (detail / 100) * 45)
    const edgeDarkness = Math.round(150 - (detail / 100) * 100)
    const colorBoost = 1.4 - (detail / 100) * 0.3

    // Step 1: Posterize (reduce colors for flat color effect)
    const factor = 255 / (colorLevels - 1)
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.round(Math.round(data[i] / factor) * factor)     // R
      data[i + 1] = Math.round(Math.round(data[i + 1] / factor) * factor) // G
      data[i + 2] = Math.round(Math.round(data[i + 2] / factor) * factor) // B
    }

    // Step 2: Edge detection (Sobel operator)
    const grayscale = new Uint8ClampedArray(width * height)
    for (let i = 0; i < data.length; i += 4) {
      grayscale[i / 4] = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114)
    }

    const edges = new Uint8ClampedArray(width * height)
    const sobelX = [-1, 0, 1, -2, 0, 2, -1, 0, 1]
    const sobelY = [-1, -2, -1, 0, 0, 0, 1, 2, 1]

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        let gx = 0, gy = 0
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            const idx = (y + ky) * width + (x + kx)
            const kernelIdx = (ky + 1) * 3 + (kx + 1)
            gx += grayscale[idx] * sobelX[kernelIdx]
            gy += grayscale[idx] * sobelY[kernelIdx]
          }
        }
        const magnitude = Math.sqrt(gx * gx + gy * gy)
        edges[y * width + x] = magnitude > edgeThreshold ? 255 : 0
      }
    }

    // Step 3: Combine posterized colors with edges (dark outlines)
    for (let i = 0; i < edges.length; i++) {
      if (edges[i] > 0) {
        const pixelIdx = i * 4
        // Darken edges for outline effect
        data[pixelIdx] = Math.max(0, data[pixelIdx] - edgeDarkness)
        data[pixelIdx + 1] = Math.max(0, data[pixelIdx + 1] - edgeDarkness)
        data[pixelIdx + 2] = Math.max(0, data[pixelIdx + 2] - edgeDarkness)
      }
    }

    // Step 4: Color boost for cartoon vibrance
    for (let i = 0; i < data.length; i += 4) {
      const avg = (data[i] + data[i + 1] + data[i + 2]) / 3
      data[i] = Math.min(255, data[i] + (data[i] - avg) * (colorBoost - 1))
      data[i + 1] = Math.min(255, data[i + 1] + (data[i + 1] - avg) * (colorBoost - 1))
      data[i + 2] = Math.min(255, data[i + 2] + (data[i + 2] - avg) * (colorBoost - 1))
    }

    ctx.putImageData(imageData, 0, 0)
  }, [])

  const generateCartoonLayer = useCallback(() => {
    const bgImg = backgroundImageRef.current
    const cartoonCanvas = cartoonCanvasRef.current
    const wrapper = wrapperRef.current

    if (!bgImg || !cartoonCanvas || !wrapper || !backgroundImage) {
      if (cartoonCanvas) {
        const ctx = cartoonCanvas.getContext('2d')
        if (ctx) ctx.clearRect(0, 0, cartoonCanvas.width, cartoonCanvas.height)
      }
      return
    }

    setIsProcessingCartoon(true)

    // Use requestAnimationFrame to not block UI
    requestAnimationFrame(() => {
      const rect = wrapper.getBoundingClientRect()

      // Create temp canvas with the background image
      const tempCanvas = document.createElement('canvas')
      tempCanvas.width = rect.width
      tempCanvas.height = rect.height
      const tempCtx = tempCanvas.getContext('2d')

      if (!tempCtx) {
        setIsProcessingCartoon(false)
        return
      }

      // Calculate object-fit: contain positioning
      const imgAspect = bgImg.naturalWidth / bgImg.naturalHeight
      const canvasAspect = rect.width / rect.height

      let drawWidth, drawHeight, drawX, drawY

      if (imgAspect > canvasAspect) {
        drawWidth = rect.width
        drawHeight = rect.width / imgAspect
        drawX = 0
        drawY = (rect.height - drawHeight) / 2
      } else {
        drawHeight = rect.height
        drawWidth = rect.height * imgAspect
        drawX = (rect.width - drawWidth) / 2
        drawY = 0
      }

      // Fill with white background first (for transparent images)
      tempCtx.fillStyle = '#ffffff'
      tempCtx.fillRect(0, 0, rect.width, rect.height)
      tempCtx.drawImage(bgImg, drawX, drawY, drawWidth, drawHeight)

      // Apply cartoon effect with current detail level
      applyCartoonEffect(tempCanvas, cartoonCanvas, cartoonDetail)
      setIsProcessingCartoon(false)
    })
  }, [backgroundImage, applyCartoonEffect, cartoonDetail])

  // Regenerate cartoon layer when background image changes or loads
  useEffect(() => {
    if (backgroundImage) {
      const img = backgroundImageRef.current
      if (img) {
        if (img.complete) {
          generateCartoonLayer()
        } else {
          img.onload = generateCartoonLayer
        }
      }
    } else {
      // Clear cartoon canvas when no background
      const cartoonCanvas = cartoonCanvasRef.current
      if (cartoonCanvas) {
        const ctx = cartoonCanvas.getContext('2d')
        if (ctx) {
          ctx.clearRect(0, 0, cartoonCanvas.width, cartoonCanvas.height)
        }
      }
    }
  }, [backgroundImage, generateCartoonLayer])

  const updateUndoRedoState = useCallback(() => {
    setCanUndo(historyIndex.current > 0)
    setCanRedo(historyIndex.current < history.current.length - 1)
  }, [])

  const saveToHistory = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx || !canvas) return

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)

    history.current = history.current.slice(0, historyIndex.current + 1)
    history.current.push(imageData)
    historyIndex.current = history.current.length - 1

    if (history.current.length > 50) {
      history.current.shift()
      historyIndex.current--
    }

    updateUndoRedoState()
  }, [updateUndoRedoState])

  const undo = useCallback(() => {
    if (historyIndex.current <= 0) return

    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx || !canvas) return

    historyIndex.current--
    ctx.putImageData(history.current[historyIndex.current], 0, 0)
    updateUndoRedoState()
  }, [updateUndoRedoState])

  const redo = useCallback(() => {
    if (historyIndex.current >= history.current.length - 1) return

    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx || !canvas) return

    historyIndex.current++
    ctx.putImageData(history.current[historyIndex.current], 0, 0)
    updateUndoRedoState()
  }, [updateUndoRedoState])

  const getCanvasCoordinates = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    }
  }, [])

  const rgbToHex = (r: number, g: number, b: number): string => {
    return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')
  }

  const pickColor = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    const wrapper = wrapperRef.current
    if (!canvas || !wrapper) return

    const rect = wrapper.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top

    // Create a temporary canvas to composite all visible layers
    const tempCanvas = document.createElement('canvas')
    tempCanvas.width = rect.width
    tempCanvas.height = rect.height
    const tempCtx = tempCanvas.getContext('2d')
    if (!tempCtx) return

    // Draw background image if present
    const bgImg = backgroundImageRef.current
    if (bgImg && backgroundImage) {
      const imgAspect = bgImg.naturalWidth / bgImg.naturalHeight
      const canvasAspect = rect.width / rect.height

      let drawWidth, drawHeight, drawX, drawY

      if (imgAspect > canvasAspect) {
        drawWidth = rect.width
        drawHeight = rect.width / imgAspect
        drawX = 0
        drawY = (rect.height - drawHeight) / 2
      } else {
        drawHeight = rect.height
        drawWidth = rect.height * imgAspect
        drawX = (rect.width - drawWidth) / 2
        drawY = 0
      }

      tempCtx.drawImage(bgImg, drawX, drawY, drawWidth, drawHeight)
    }

    // Draw cartoon layer if visible
    const cartoonCanvas = cartoonCanvasRef.current
    if (showCartoonLayer && cartoonCanvas && cartoonCanvas.width > 0) {
      tempCtx.drawImage(cartoonCanvas, 0, 0)
    }

    // Draw the user's canvas on top
    tempCtx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, rect.width, rect.height)

    // Sample the pixel
    const pixelData = tempCtx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data

    if (pixelData[3] > 0 || bgImg) {
      const pickedColor = rgbToHex(pixelData[0], pixelData[1], pixelData[2])
      setColor(pickedColor)
    }

    setTool('brush')
  }, [backgroundImage, showCartoonLayer])

  const startDrawing = useCallback((clientX: number, clientY: number) => {
    if (tool === 'picker') {
      pickColor(clientX, clientY)
      return
    }
    setIsDrawing(true)
    lastPos.current = getCanvasCoordinates(clientX, clientY)
  }, [getCanvasCoordinates, tool, pickColor])

  const draw = useCallback((clientX: number, clientY: number) => {
    if (tool === 'picker' || !isDrawing) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx || !lastPos.current) return

    const currentPos = getCanvasCoordinates(clientX, clientY)

    ctx.beginPath()
    ctx.strokeStyle = color
    ctx.lineWidth = brushSize
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.moveTo(lastPos.current.x, lastPos.current.y)
    ctx.lineTo(currentPos.x, currentPos.y)
    ctx.stroke()

    lastPos.current = currentPos
  }, [isDrawing, color, brushSize, getCanvasCoordinates, tool])

  const stopDrawing = useCallback(() => {
    if (isDrawing) {
      saveToHistory()
    }
    setIsDrawing(false)
    lastPos.current = null
  }, [isDrawing, saveToHistory])

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    startDrawing(e.clientX, e.clientY)
  }, [startDrawing])

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    draw(e.clientX, e.clientY)
  }, [draw])

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const touch = e.touches[0]
    startDrawing(touch.clientX, touch.clientY)
  }, [startDrawing])

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const touch = e.touches[0]
    draw(touch.clientX, touch.clientY)
  }, [draw])

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    stopDrawing()
  }, [stopDrawing])

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx || !canvas) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    saveToHistory()
  }, [saveToHistory])

  const handleImageUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (event) => {
      setBackgroundImage(event.target?.result as string)
    }
    reader.readAsDataURL(file)
  }, [])

  const removeBackgroundImage = useCallback(() => {
    setBackgroundImage(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }, [])

  const initializeCanvas = useCallback(() => {
    const canvas = canvasRef.current
    const wrapper = wrapperRef.current
    if (!canvas || !wrapper) return

    const currentImageData = canvas.width > 0 && canvas.height > 0
      ? canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)
      : null

    const rect = wrapper.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    const width = rect.width
    const height = rect.height

    canvas.width = width * dpr
    canvas.height = height * dpr

    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.scale(dpr, dpr)

      if (currentImageData && history.current.length > 0) {
        ctx.putImageData(history.current[historyIndex.current], 0, 0)
      } else {
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        history.current = [imageData]
        historyIndex.current = 0
        updateUndoRedoState()
      }
    }

    // Regenerate cartoon layer on resize
    if (backgroundImage) {
      generateCartoonLayer()
    }
  }, [updateUndoRedoState, backgroundImage, generateCartoonLayer])

  useEffect(() => {
    initializeCanvas()

    const handleResize = () => {
      initializeCanvas()
    }

    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [initializeCanvas])

  useEffect(() => {
    const handleMouseUp = () => stopDrawing()
    const handleTouchEndGlobal = () => stopDrawing()

    window.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('touchend', handleTouchEndGlobal)
    return () => {
      window.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('touchend', handleTouchEndGlobal)
    }
  }, [stopDrawing])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault()
        redo()
      }
      if (e.key === 'i' && !e.ctrlKey && !e.metaKey) {
        setTool(t => t === 'picker' ? 'brush' : 'picker')
      }
      if (e.key === 'b' && !e.ctrlKey && !e.metaKey) {
        setTool('brush')
      }
      if (e.key === 'c' && !e.ctrlKey && !e.metaKey) {
        setShowCartoonLayer(s => !s)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [undo, redo])

  const presetColors = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff']

  return (
    <div className="drawing-container">
      <div className="toolbar">
        <div className="toolbar-row toolbar-row-actions">
          <div className="tool-section">
            <button
              className={`tool-btn ${tool === 'brush' ? 'active' : ''}`}
              onClick={() => setTool('brush')}
              aria-label="Brush tool"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 19l7-7 3 3-7 7-3-3z" />
                <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                <path d="M2 2l7.586 7.586" />
                <circle cx="11" cy="11" r="2" />
              </svg>
              <span className="btn-label">Brush</span>
            </button>
            <button
              className={`tool-btn ${tool === 'picker' ? 'active' : ''}`}
              onClick={() => setTool('picker')}
              aria-label="Color picker tool"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M2 22l1-1h3l9-9" />
                <path d="M3 21v-3l9-9" />
                <path d="M15 6l3-3 3 3-3 3" />
                <path d="M12 9l6 6" />
              </svg>
              <span className="btn-label">Picker</span>
            </button>
          </div>

          <div className="history-section">
            <button className="tool-btn" onClick={undo} disabled={!canUndo} aria-label="Undo">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 10h10a5 5 0 0 1 5 5v2" />
                <path d="M3 10l4-4M3 10l4 4" />
              </svg>
              <span className="btn-label">Undo</span>
            </button>
            <button className="tool-btn" onClick={redo} disabled={!canRedo} aria-label="Redo">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 10H11a5 5 0 0 0-5 5v2" />
                <path d="M21 10l-4-4M21 10l-4 4" />
              </svg>
              <span className="btn-label">Redo</span>
            </button>
          </div>

          <div className="action-buttons">
            <label htmlFor="image-upload" className="tool-btn upload-btn">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
              <span className="btn-label">Image</span>
            </label>
            <input
              ref={fileInputRef}
              id="image-upload"
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              hidden
            />
            {backgroundImage && (
              <>
                <div className="cartoon-controls">
                  <button
                    className={`tool-btn cartoon-btn ${showCartoonLayer ? 'active' : ''}`}
                    onClick={() => setShowCartoonLayer(s => !s)}
                    disabled={isProcessingCartoon}
                    aria-label="Toggle cartoon layer"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                      <line x1="9" y1="9" x2="9.01" y2="9" strokeWidth="3" strokeLinecap="round" />
                      <line x1="15" y1="9" x2="15.01" y2="9" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                    <span className="btn-label">{isProcessingCartoon ? '...' : 'Cartoon'}</span>
                  </button>
                  {showCartoonLayer && (
                    <div className="cartoon-detail-slider">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={cartoonDetail}
                        onChange={(e) => setCartoonDetail(Number(e.target.value))}
                        disabled={isProcessingCartoon}
                        aria-label={`Cartoon detail: ${cartoonDetail}%`}
                      />
                      <span className="detail-label">{cartoonDetail}%</span>
                    </div>
                  )}
                </div>
                <button className="tool-btn remove-btn" onClick={removeBackgroundImage} aria-label="Remove image">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                  <span className="btn-label">Remove</span>
                </button>
              </>
            )}
            <button className="tool-btn clear-btn" onClick={clearCanvas} aria-label="Clear drawing">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
              </svg>
              <span className="btn-label">Clear</span>
            </button>
          </div>
        </div>

        <div className="toolbar-row toolbar-row-settings">
          <div className="color-section">
            <input
              id="color-picker"
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              aria-label="Pick color"
            />
            <div className="preset-colors">
              {presetColors.map((presetColor) => (
                <button
                  key={presetColor}
                  className={`color-swatch ${color === presetColor ? 'active' : ''}`}
                  style={{ backgroundColor: presetColor }}
                  onClick={() => setColor(presetColor)}
                  aria-label={`Select color ${presetColor}`}
                />
              ))}
            </div>
          </div>

          <div className="brush-section">
            <div className="brush-preview" style={{ width: brushSize, height: brushSize, backgroundColor: color }} />
            <input
              id="brush-size"
              type="range"
              min="1"
              max="50"
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              aria-label={`Brush size: ${brushSize}px`}
            />
            <span className="brush-size-label">{brushSize}px</span>
          </div>
        </div>
      </div>

      <div className="canvas-wrapper" ref={wrapperRef}>
        {backgroundImage && (
          <img
            ref={backgroundImageRef}
            src={backgroundImage}
            alt="Background"
            className="background-image"
            crossOrigin="anonymous"
          />
        )}
        <canvas
          ref={cartoonCanvasRef}
          className={`cartoon-canvas ${showCartoonLayer && backgroundImage ? 'visible' : ''}`}
        />
        <canvas
          ref={canvasRef}
          className={`drawing-canvas ${tool === 'picker' ? 'picker-cursor' : ''}`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={stopDrawing}
          onMouseLeave={stopDrawing}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        />
      </div>
    </div>
  )
}

export default DrawingCanvas
