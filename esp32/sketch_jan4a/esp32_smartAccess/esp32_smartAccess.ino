// ----- AJOUT -----
bool doorIsOpen = false;
unsigned long lastCommandCheck = 0;
#include <WiFi.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <MFRC522.h>
#include <WiFiManager.h>
#include <ESP32Servo.h>

/* ---------- CONFIG ---------- */
#define SS_PIN     5
#define RST_PIN    22
#define SERVO_PIN  12

#define DOOR_CLOSED  0
#define DOOR_OPEN    120

const char* SERVER_URL = "http://192.168.1.16:3000";
const char* DEVICE_ID  = "ESP32-charikat-dajej";

/* ---------- OBJECTS ---------- */
MFRC522 rfid(SS_PIN, RST_PIN);
Servo doorServo;

/* ---------- SETUP ---------- */
void setup() {
  Serial.begin(115200);
  delay(500);

  /* ---- WiFi ---- */
  WiFiManager wm;
  wm.autoConnect("ESP32-SmartAccess");

  Serial.println("✅ WiFi connecté");
  Serial.println(WiFi.localIP());

  /* ---- RFID ---- */
  SPI.begin();
  rfid.PCD_Init();
  Serial.println("📡 RFID prêt");

  /* ---- Servo ---- */
  doorServo.attach(SERVO_PIN);
  doorServo.write(DOOR_CLOSED);
  Serial.println("🚪 Servo initialisé (porte fermée)");

  /* ---- Register ESP32 ---- */
  registerESP32();
}

/* ---------- LOOP ---------- */
void loop() {
  checkDoorCommand();
  if (!rfid.PICC_IsNewCardPresent()) return;
  if (!rfid.PICC_ReadCardSerial()) return;

  String badgeId = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) badgeId += "0";
    badgeId += String(rfid.uid.uidByte[i], HEX);
  }
  badgeId.toUpperCase();

  Serial.println("🎫 Badge détecté : " + badgeId);

  bool access = sendScan(badgeId);

  if (access) {
    openDoor();
    delay(3000);
    closeDoor();
  } else {
    Serial.println("⛔ Accès refusé");
  }

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  delay(2000);
}

/* ---------- REGISTER DEVICE ---------- */
void registerESP32() {
  HTTPClient http;
  http.begin(String(SERVER_URL) + "/api/esp32/register");
  http.addHeader("Content-Type", "application/json");

  String payload = "{\"deviceId\":\"" + String(DEVICE_ID) + "\"}";
  int code = http.POST(payload);

  Serial.println("📥 REGISTER code : " + String(code));
  Serial.println(http.getString());

  http.end();
}

/* ---------- SEND SCAN ---------- */
bool sendScan(String badgeId) {
  HTTPClient http;
  http.begin(String(SERVER_URL) + "/api/esp32/scan");
  http.addHeader("Content-Type", "application/json");

  String payload =
    "{\"deviceId\":\"" + String(DEVICE_ID) +
    "\",\"badgeId\":\"" + badgeId + "\"}";

  int code = http.POST(payload);
  String response = http.getString();

  Serial.println("📤 SCAN code : " + String(code));
  Serial.println("📨 Réponse : " + response);

  http.end();

  if (code == 200 && response.indexOf("\"accessGranted\":true") != -1) {
    return true;
  }
  return false;
}

/* ---------- SERVO CONTROL ---------- */
void openDoor() {
  Serial.println("🔓 Ouverture porte");
  for (int pos = DOOR_CLOSED; pos <= DOOR_OPEN; pos++) {
    doorServo.write(pos);
    delay(20);
  }
}

void closeDoor() {
  Serial.println("🔒 Fermeture porte");
  for (int pos = DOOR_OPEN; pos >= DOOR_CLOSED; pos--) {
    doorServo.write(pos);
    delay(20);
  }
}
// ----- AJOUT : CHECK COMMAND DASHBOARD -----
void checkDoorCommand() {
  if (millis() - lastCommandCheck < 1000) return; // polling 1s
  lastCommandCheck = millis();

  HTTPClient http;
  http.begin(String(SERVER_URL) + "/api/door/command/" + DEVICE_ID);
  int code = http.GET();

  if (code == 200) {
    String response = http.getString();

    if (response.indexOf("\"open\"") != -1 && !doorIsOpen) {
      openDoor();
      doorIsOpen = true;
    }

    if (response.indexOf("\"close\"") != -1 && doorIsOpen) {
      closeDoor();
      doorIsOpen = false;
    }
  }

  http.end();
}

