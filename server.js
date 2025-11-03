const express = require("express");
const axios = require("axios");
const crypto = require("crypto");
const cors = require("cors");
require("dotenv").config();

// --- Your PTZ Controller class (shortened: removed duration waits) ---
class OnvifPtzController {
  constructor(cameraIp, username, password, profileToken = "Profile000") {
    this.cameraIp = cameraIp;
    this.username = username;
    this.password = password;
    this.profileToken = profileToken;
    this.ptzServiceUrl = `http://${cameraIp}/onvif/ptz_service`;
  }

  generateAuth() {
    const created = new Date().toISOString();
    const nonceRaw = Math.random().toString(36).substring(2, 15);
    const nonce = Buffer.from(nonceRaw).toString("base64");

    const hash = crypto.createHash("sha1");
    hash.update(Buffer.from(nonceRaw));
    hash.update(created);
    hash.update(this.password);
    const passwordDigest = hash.digest("base64");

    return { username: this.username, passwordDigest, nonce, created };
  }

  createContinuousMoveEnvelope(zoomDirection) {
    const auth = this.generateAuth();
    return `<v:Envelope xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:d="http://www.w3.org/2001/XMLSchema" xmlns:c="http://www.w3.org/2003/05/soap-encoding" xmlns:v="http://www.w3.org/2003/05/soap-envelope">
      <v:Header>
        <Action mustUnderstand="1" xmlns="http://www.w3.org/2005/08/addressing">http://www.onvif.org/ver20/ptz/wsdl/ContinuousMove</Action>
        <Security xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
          <UsernameToken>
            <Username>${auth.username}</Username>
            <Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${auth.passwordDigest}</Password>
            <Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${auth.nonce}</Nonce>
            <Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${auth.created}</Created>
          </UsernameToken>
        </Security>
      </v:Header>
      <v:Body>
        <ContinuousMove xmlns="http://www.onvif.org/ver20/ptz/wsdl">
          <ProfileToken>${this.profileToken}</ProfileToken>
          <Velocity>
            <Zoom x="${zoomDirection}" xmlns="http://www.onvif.org/ver10/schema"/>
          </Velocity>
        </ContinuousMove>
      </v:Body>
    </v:Envelope>`;
  }

  createStopEnvelope() {
    const auth = this.generateAuth();
    return `<v:Envelope xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:d="http://www.w3.org/2001/XMLSchema" xmlns:c="http://www.w3.org/2003/05/soap-encoding" xmlns:v="http://www.w3.org/2003/05/soap-envelope">
      <v:Header>
        <Action mustUnderstand="1" xmlns="http://www.w3.org/2005/08/addressing">http://www.onvif.org/ver20/ptz/wsdl/Stop</Action>
        <Security xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
          <UsernameToken>
            <Username>${auth.username}</Username>
            <Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${auth.passwordDigest}</Password>
            <Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${auth.nonce}</Nonce>
            <Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${auth.created}</Created>
          </UsernameToken>
        </Security>
      </v:Header>
      <v:Body>
        <Stop xmlns="http://www.onvif.org/ver20/ptz/wsdl">
          <ProfileToken>${this.profileToken}</ProfileToken>
          <PanTilt>true</PanTilt>
          <Zoom>true</Zoom>
        </Stop>
      </v:Body>
    </v:Envelope>`;
  }

  async sendSoapRequest(envelope) {
    try {
      const response = await axios.post(this.ptzServiceUrl, envelope, {
        headers: { "Content-Type": "application/soap+xml;charset=utf-8" },
        timeout: 5000,
      });
      return response.data;
    } catch (error) {
      throw new Error(`SOAP request failed: ${error.message}`);
    }
  }

  async zoomIn() {
    const moveResponse = await this.sendSoapRequest(this.createContinuousMoveEnvelope("0.01"));
    const stopResponse = await this.sendSoapRequest(this.createStopEnvelope());
    return {
      moveResponse,
      stopResponse,
      direction: 'in',
      timestamp: new Date().toISOString()
    };
  }

  async zoomOut() {
    const moveResponse = await this.sendSoapRequest(this.createContinuousMoveEnvelope("-0.01"));
    const stopResponse = await this.sendSoapRequest(this.createStopEnvelope());
    return {
      moveResponse,
      stopResponse,
      direction: 'out',
      timestamp: new Date().toISOString()
    };
  }
}

// --- Express Web Server ---
const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS for all origins
app.use(cors({
  origin: "*",
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

// Configure your camera here
const CAMERA_IP = process.env.CAMERA_IP;
const USERNAME = process.env.CAMERA_USERNAME || "admin";
const PASSWORD = process.env.CAMERA_PASSWORD;
const PROFILE_TOKEN = process.env.PROFILE_TOKEN || "Profile000";

const ptzController = new OnvifPtzController(
  CAMERA_IP,
  USERNAME,
  PASSWORD,
  PROFILE_TOKEN
);

// Serve inline HTML
app.get("/", (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>PTZ Zoom Control</title>
        <style>
          body { 
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; 
            text-align: center; 
            margin: 0; 
            padding: 20px; 
            background: #f5f5f5;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
            justify-content: center;
            align-items: center;
          }
          .container {
            background: white;
            padding: 30px;
            border-radius: 12px;
            box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
            max-width: 400px;
            width: 100%;
          }
          h1 {
            color: #333;
            margin-bottom: 30px;
          }
          button { 
            padding: 20px 40px; 
            margin: 15px; 
            font-size: 18px; 
            cursor: pointer; 
            border: none;
            border-radius: 8px;
            background: #007bff;
            color: white;
            transition: all 0.2s;
            min-width: 140px;
            touch-action: manipulation;
          }
          button:hover {
            background: #0056b3;
            transform: translateY(-1px);
          }
          button[style*="background: #28a745"]:hover {
            background: #218838 !important;
          }
          button[style*="background: #dc3545"]:hover {
            background: #c82333 !important;
          }
          button:active {
            transform: translateY(0);
            background: #004085;
          }
          .button-container {
            display: flex;
            flex-direction: column;
            gap: 10px;
          }
          @media (min-width: 480px) {
            .button-container {
              flex-direction: row;
              justify-content: center;
            }
          }
        </style>
        <script>
          let zoomInterval = null;
          let sequentialOperation = null;
          
          function startZoom(direction) {
            if (zoomInterval) return;
            
            const endpoint = direction === 'in' ? '/zoom/in' : '/zoom/out';
            
            // Start immediately
            fetch(endpoint)
              .then(response => response.json())
              .then(data => console.log('Zoom response:', data))
              .catch(err => alert('Error: ' + err.message));
            
            // Continue every 350ms 
            zoomInterval = setInterval(() => {
              fetch(endpoint)
                .then(response => response.json())
                .then(data => console.log('Zoom response:', data))
                .catch(err => alert('Error: ' + err.message));
            }, 350);
          }
          
          function stopZoom() {
            if (zoomInterval) {
              clearInterval(zoomInterval);
              zoomInterval = null;
            }
          }

          async function executeSequentialZoom(type) {
            // Stop any current operations
            if (sequentialOperation) {
              sequentialOperation.abort = true;
            }
            stopZoom();
            
            const operation = { abort: false };
            sequentialOperation = operation;
            const responses = [];
            
            try {
              if (type === 'wide') {
                // Wide: 7 zoom out operations
                for (let i = 0; i < 7; i++) {
                  if (operation.abort) break;
                  await fetch('/zoom/out');
                  if (i < 6) await new Promise(resolve => setTimeout(resolve, 100));
                }
              } else if (type === 'close') {
                // Close: 5 zoom in operations  
                for (let i = 0; i < 5; i++) {
                  if (operation.abort) break;
                  await fetch('/zoom/in');
                  if (i < 4) await new Promise(resolve => setTimeout(resolve, 100));
                }
              }
            } catch (err) {
              alert('Error: ' + err.message);
            } finally {
              if (sequentialOperation === operation) {
                sequentialOperation = null;
              }
            }
          }
        </script>
      </head>
      <body>
        <div class="container">
          <h1>PTZ Zoom Control</h1>
          <div class="button-container">
            <button onmousedown="startZoom('in')" onmouseup="stopZoom()" onmouseleave="stopZoom()" ontouchstart="startZoom('in')" ontouchend="stopZoom()">Zoom In</button>
            <button onmousedown="startZoom('out')" onmouseup="stopZoom()" onmouseleave="stopZoom()" ontouchstart="startZoom('out')" ontouchend="stopZoom()">Zoom Out</button>
          </div>
          <div class="button-container" style="margin-top: 20px;">
            <button onclick="executeSequentialZoom('wide')" style="background: #28a745;">Wide</button>
            <button onclick="executeSequentialZoom('close')" style="background: #dc3545;">Close</button>
          </div>
        </div>
      </body>
    </html>
  `);
});

app.get("/zoom/in", async (req, res) => {
  try {
    const result = await ptzController.zoomIn();
    res.json({
      success: true,
      message: "Zoom in command sent",
      data: result
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: "Error: " + err.message,
      data: null
    });
  }
});

app.get("/zoom/out", async (req, res) => {
  try {
    const result = await ptzController.zoomOut();
    res.json({
      success: true,
      message: "Zoom out command sent",
      data: result
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: "Error: " + err.message,
      data: null
    });
  }
});

app.listen(PORT, () => {
  console.log(`Zoom control server running at http://localhost:${PORT}`);
});
