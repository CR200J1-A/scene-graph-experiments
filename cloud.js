const vertexSource = `
attribute vec3 xyz;
attribute vec3 rgb;
uniform vec3 center;
uniform vec2 offset;
uniform vec4 angles;
uniform vec2 scale;
uniform float size;
varying vec3 color;
void main(){
  vec3 p = xyz - center;
  float x = p.x * angles.x - p.y * angles.y;
  float y = p.x * angles.y + p.y * angles.x;
  float z = p.z * angles.z - y * angles.w;
  float depth = p.z * angles.w + y * angles.z;
  gl_Position = vec4(vec2(x,z) * scale + offset, clamp(depth * scale.y * 0.06,-0.98,0.98), 1.0);
  gl_PointSize = size;
  color = rgb;
}`;
const fragmentSource = `
precision mediump float;
varying vec3 color;
void main(){ gl_FragColor = vec4(color,1.0); }
`;

export function pointViewer(canvas) {
  const gl = canvas.getContext('webgl', {alpha:false, antialias:true});
  if (!gl) throw new Error('此浏览器无法初始化 WebGL。原始点云仍可下载。');
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const xyz = gl.getAttribLocation(program,'xyz');
  const rgb = gl.getAttribLocation(program,'rgb');
  const uniforms = Object.fromEntries(['center','offset','angles','scale','size'].map(
    key => [key, gl.getUniformLocation(program,key)]));
  gl.enableVertexAttribArray(xyz);
  gl.enableVertexAttribArray(rgb);
  const layers = ['scene','object','axis','anchor'].map(() => ({buffer:gl.createBuffer(), count:0}));
  let center = [0,0,0], extent = 1, yaw, pitch, zoom, xOffset, yOffset;
  let request = 0;
  let drag;

  function draw() {
    request = 0;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(.06,.11,.15,1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const factor = zoom / extent;
    const aspect = canvas.width / canvas.height;
    gl.uniform3fv(uniforms.center,center);
    gl.uniform2f(uniforms.offset,xOffset,yOffset);
    gl.uniform4f(uniforms.angles,Math.cos(yaw),Math.sin(yaw),Math.cos(pitch),Math.sin(pitch));
    gl.uniform2f(uniforms.scale,factor / Math.max(1,aspect),factor * Math.min(1,aspect));
    layers.forEach(({buffer,count}, index) => {
      if (index === 1) gl.disable(gl.DEPTH_TEST);
      if (!count) return;
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.vertexAttribPointer(xyz,3,gl.FLOAT,false,24,0);
      gl.vertexAttribPointer(rgb,3,gl.FLOAT,false,24,12);
      gl.uniform1f(uniforms.size,[1.4,2.3,1,7][index] * ratio);
      gl.drawArrays(index === 2 ? gl.LINES : gl.POINTS,0,count);
    });
  }

  function render() {
    if (!request) request = requestAnimationFrame(draw);
  }

  function upload(index,data) {
    const layer = layers[index];
    gl.bindBuffer(gl.ARRAY_BUFFER,layer.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    layer.count = data.length / 6;
    render();
  }

  function reset() {
    yaw = .52;
    pitch = -.60;
    zoom = 1;
    xOffset = yOffset = 0;
    render();
  }

  function setScene(data) {
    if (data.length) {
      const low = [Infinity,Infinity,Infinity], high = [-Infinity,-Infinity,-Infinity];
      for (let i=0; i<data.length; i+=6) {
        for (let k=0; k<3; k++) {
          low[k] = Math.min(low[k],data[i+k]);
          high[k] = Math.max(high[k],data[i+k]);
        }
      }
      center = low.map((value,k) => (value + high[k]) / 2);
      extent = Math.max(.001,Math.hypot(...high.map((value,k) => value-low[k])) * .56);
    }
    upload(0,data);
    reset();
  }

  function setJoint(model, data) {
    const empty = new Float32Array();
    upload(1,data || empty);
    if (!model?.position || !model?.axis || !Math.hypot(...model.axis)) {
      upload(2,empty);
      upload(3,empty);
      return;
    }
    const unit = model.axis.map(x => x / Math.hypot(...model.axis));
    const reference = model.objects[0]?.center || model.position;
    const shift = unit.reduce((sum,x,i) => sum + x * (reference[i]-model.position[i]),0);
    const foot = model.position.map((x,i) => x + shift * unit[i]);
    const color = model.type === 'revolute' ? [.19,1,.84] : [1,.44,.18];
    const span = Math.min(extent * .16, .65);
    const start = foot.map((x,i) => x-unit[i]*span);
    const end = foot.map((x,i) => x+unit[i]*span);
    upload(2,new Float32Array([...start,...color,...end,...color]));
    upload(3,new Float32Array([...foot,...color]));
  }

  function magnify(multiplier) {
    zoom = Math.min(40,Math.max(.12,zoom * multiplier));
    render();
  }

  canvas.addEventListener('pointerdown',event => {
    canvas.setPointerCapture(event.pointerId);
    drag = [event.clientX,event.clientY,event.pointerId];
  });
  canvas.addEventListener('pointermove',event => {
    if (!drag || drag[2] !== event.pointerId) return;
    const dx = event.clientX - drag[0], dy = event.clientY - drag[1];
    drag = [event.clientX,event.clientY,event.pointerId];
    if (event.shiftKey) {
      xOffset += dx * 2 / canvas.clientWidth;
      yOffset -= dy * 2 / canvas.clientHeight;
    } else {
      yaw += dx * .008;
      pitch += dy * .008;
    }
    render();
  });
  canvas.addEventListener('lostpointercapture',() => { drag = null; });
  canvas.addEventListener('wheel',event => {
    event.preventDefault();
    magnify(Math.exp(-event.deltaY * .001));
  },{passive:false});
  canvas.addEventListener('keydown',event => {
    switch(event.key) {
      case 'ArrowLeft': yaw -= .12; break;
      case 'ArrowRight': yaw += .12; break;
      case 'ArrowUp': pitch -= .12; break;
      case 'ArrowDown': pitch += .12; break;
      case '+': case '=': magnify(1.2); break;
      case '-': magnify(1/1.2); break;
      default: return;
    }
    event.preventDefault();
    render();
  });
  new ResizeObserver(render).observe(canvas);
  reset();
  return {setScene,setJoint,reset};
}
