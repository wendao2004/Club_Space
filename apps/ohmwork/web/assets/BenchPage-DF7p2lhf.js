import{E as e,G as t,J as n,Z as r,a as i,c as a,l as o,o as s}from"./course-Cik3ItjR.js";import{D as c,E as l,H as u,U as d,_ as f,g as p,it as m,ot as h,p as g,ut as _}from"./index-DtOBbpYV.js";import{t as v}from"./chevron-down-COhsuiJ-.js";import{t as y}from"./chevron-left-BXfTsTLw.js";import{t as b}from"./chevron-right-DOjXeETj.js";import{i as x,n as S,r as C}from"./info-Z5BvGP7c.js";import{a as w,i as T,n as E,o as D}from"./CircuitView-k_jLx79x.js";var O={name:`message-circle`,size:24,node:[[`path`,{d:`M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719`,key:`1sd12s`}]]};O.node;var k=t(O),A=r(n(),1),j=[{id:`led`,group:`start`,lesson:`semiconductors/leds-zeners`,title:{zh:`LED 限流`,en:`LED with its resistor`},parts:`net 5V power
R1 resistor 330Ω  1:5V 2:n1
D1 led red  a:n1 k:GND`,steps:{zh:`step 限流 [R1]: LED 自己占 2 V，剩下 3 V 落在 R1 上，3 V / 330 Ω ≈ 9 mA
flow 5V > R1 > D1 > GND`,en:`step Current [R1]: the LED keeps 2 V for itself, the other 3 V sit across R1: 3 V / 330 Ω ≈ 9 mA
flow 5V > R1 > D1 > GND`}},{id:`divider`,group:`start`,lesson:`basics/voltage-divider`,title:{zh:`分压测 12 V`,en:`Measuring 12 V with a divider`},parts:`net 12V power
net ADC output
R1 resistor 30kΩ  1:12V 2:ADC
R2 resistor 10kΩ  1:ADC 2:GND
C1 capacitor 100nF  1:ADC 2:GND`,steps:{zh:`step 分压 [R1 R2 ADC]: 12 V × 10 / (30 + 10) = 3 V，单片机的 ADC 量得了
flow 12V > R1 > ADC > R2 > GND
step 滤波 [C1]: C1 把毛刺短路到地，读数不乱跳`,en:`step Divide [R1 R2 ADC]: 12 V × 10 / (30 + 10) = 3 V, within what the ADC can take
flow 12V > R1 > ADC > R2 > GND
step Filter [C1]: C1 shorts spikes to ground, so the reading holds still`}},{id:`button`,group:`start`,lesson:`schematics/common-blocks`,title:{zh:`按键输入`,en:`Reading a button`},parts:`net 3V3 power
net KEY output
R1 resistor 10kΩ  1:3V3 2:KEY
SW1 button  1:KEY 2:GND
C1 capacitor 100nF  1:KEY 2:GND`,steps:{zh:`step 松开 [R1 KEY]: R1 把 KEY 拉到 3.3 V，读到 1
step 按下 [R1 SW1 KEY]: 按键把 KEY 接到地，读到 0，R1 上只流过 0.33 mA
flow 3V3 > R1 > SW1 > GND
step 消抖 [C1]: 触点弹跳时，C1 让 KEY 的电压慢慢变，单片机不会数成好几下`,en:`step Released [R1 KEY]: R1 pulls KEY up to 3.3 V, read as 1
step Pressed [R1 SW1 KEY]: the button ties KEY to ground, read as 0, with only 0.33 mA through R1
flow 3V3 > R1 > SW1 > GND
step Debounce [C1]: while the contact bounces, C1 lets KEY change slowly, so one press isn't counted as several`}},{id:`relay`,group:`drive`,lesson:`components/switches-relays`,title:{zh:`三极管驱动继电器`,en:`Transistor drives a relay`},parts:`net 5V power
net IN input
R1 resistor 1kΩ  1:IN 2:base
R2 resistor 10kΩ  1:base 2:GND
Q1 npn S8050  b:base c:coil e:GND
K1 coil 5V  1:5V 2:coil
D1 diode 1N4148  a:coil k:5V`,steps:{zh:`step 导通 [R1 Q1 K1]: IN 为高时约 2.6 mA 流进基极，Q1 导通，线圈得电
flow IN > R1 > Q1 > GND
flow 5V > K1 > Q1 > GND
step 关断 [K1 D1]: IN 变低的一瞬间，线圈的电流停不下来，从 D1 绕回去
flow K1 > D1 > K1
step 上电时 [R2]: 单片机引脚还没准备好，R2 把基极按在地上，继电器不会乱跳`,en:`step On [R1 Q1 K1]: with IN high about 2.6 mA flows into the base, Q1 conducts and the coil is powered
flow IN > R1 > Q1 > GND
flow 5V > K1 > Q1 > GND
step Off [K1 D1]: the moment IN goes low the coil's current can't just stop, so it loops through D1
flow K1 > D1 > K1
step At power-up [R2]: while the microcontroller's pin isn't ready yet, R2 holds the base at ground and the relay stays quiet`}},{id:`motor`,group:`drive`,lesson:`semiconductors/mosfet`,title:{zh:`MOSFET 驱动电机`,en:`MOSFET drives a motor`},parts:`net 12V power
net PWM input
R1 resistor 100Ω  1:PWM 2:gate
R2 resistor 10kΩ  1:gate 2:GND
Q1 nmos AO3400  g:gate d:drain s:GND
M1 motor 12V  1:12V 2:drain
D1 schottky SS34  a:drain k:12V`,steps:{zh:`step 导通 [R1 Q1 M1]: PWM 为高，栅极有了电压，Q1 导通，电机转
flow 12V > M1 > Q1 > GND
step 关断 [M1 D1]: PWM 为低，Q1 断开，电机线圈的电流从 D1 续流
flow M1 > D1 > M1
step 默认关 [R2]: 引脚悬空时 R2 把栅极拉到地，电机不会自己转`,en:`step On [R1 Q1 M1]: PWM is high, the gate has its voltage, Q1 conducts and the motor turns
flow 12V > M1 > Q1 > GND
step Off [M1 D1]: PWM is low, Q1 opens, and the motor winding's current carries on through D1
flow M1 > D1 > M1
step Off by default [R2]: with the pin floating, R2 pulls the gate to ground and the motor stays still`}},{id:`highside`,group:`drive`,lesson:`semiconductors/mosfet`,title:{zh:`高边开关（IN 为高时导通）`,en:`High-side switch (on when IN is high)`},parts:`net 12V power
net IN input
net OUT output
Q1 pmos AO3401  s:12V g:gate d:OUT
R1 resistor 10kΩ  1:12V 2:gate
Q2 npn S8050  b:base c:gate e:GND
R2 resistor 1kΩ  1:IN 2:base
RL resistor 100Ω "负载"  1:OUT 2:GND`,steps:{zh:`step 关断 [R1 Q1]: IN 为低，Q2 不通，R1 把栅极拉到 12 V，栅极和源极一样高，Q1 不通
step 导通 [Q2 Q1 RL]: IN 为高，Q2 把栅极拉到地，Q1 导通，12 V 送到负载
flow 12V > R1 > Q2 > GND
flow 12V > Q1 > RL > GND`,en:`step Off [R1 Q1]: IN is low and Q2 doesn't conduct; R1 pulls the gate up to 12 V, level with the source, so Q1 is off
step On [Q2 Q1 RL]: IN is high, Q2 pulls the gate to ground, Q1 conducts and 12 V reaches the load
flow 12V > R1 > Q2 > GND
flow 12V > Q1 > RL > GND`}},{id:`opamp`,group:`analog`,lesson:`analog/opamp-circuits`,title:{zh:`同相放大 11 倍（1 + R2 / R1）`,en:`Non-inverting amplifier, gain 11 (1 + R2 / R1)`},parts:`net VIN input
net VOUT output
U1 opamp LM358  in+:VIN in-:fb out:VOUT
R2 resistor 10kΩ  1:VOUT 2:fb
R1 resistor 1kΩ  1:fb 2:GND`,steps:{zh:`step 反馈 [R1 R2]: 输出经 R2、R1 分压送回反相端，只送回 1/11
flow VOUT > R2 > R1 > GND
step 放大 [U1]: 运放让两个输入端一样高，所以输出是输入的 1 + 10/1 = 11 倍`,en:`step Feedback [R1 R2]: R2 and R1 divide the output and hand 1/11 of it back to the inverting input
flow VOUT > R2 > R1 > GND
step Amplify [U1]: the op-amp keeps its two inputs level, so the output is 1 + 10/1 = 11 times the input`}},{id:`thermostat`,group:`analog`,lesson:`sensors/temperature`,title:{zh:`温度高了就响（NTC 加比较器）`,en:`Buzzer when it gets hot (NTC and comparator)`},parts:`net 5V power
RT1 thermistor NTC10k  1:SENSE 2:GND
R1 resistor 10kΩ  1:5V 2:SENSE
R2 resistor 10kΩ  1:5V 2:REF
R3 resistor 4.7kΩ  1:REF 2:GND
U1 opamp LM393  in+:REF in-:SENSE out:OUT v+:5V v-:GND
R4 resistor 4.7kΩ "上拉"  1:5V 2:OUT
R5 resistor 1kΩ  1:OUT 2:base
Q1 npn S8050  b:base c:buz e:GND
BZ1 buzzer 5V  +:5V -:buz`,steps:{zh:`step 感温 [RT1 R1 SENSE]: 温度升高，RT1 变小，SENSE 的电压下降
flow 5V > R1 > RT1 > GND
step 比较 [U1 REF R2 R3]: 参考点 REF 是 1.6 V。SENSE 降到它以下，比较器放开输出
step 动作 [R4 R5 Q1 BZ1]: LM393 自己拉不高，靠 R4 把 OUT 拉高，Q1 导通，蜂鸣器响
flow 5V > R4 > R5 > Q1 > GND
flow 5V > BZ1 > Q1 > GND`,en:`step Sense [RT1 R1 SENSE]: it gets warmer, RT1 falls and so does the voltage at SENSE
flow 5V > R1 > RT1 > GND
step Compare [U1 REF R2 R3]: the reference REF is 1.6 V. Once SENSE drops below it, the comparator lets go of its output
step Act [R4 R5 Q1 BZ1]: an LM393 can't drive its output high, so R4 pulls OUT up, Q1 conducts and the buzzer sounds
flow 5V > R4 > R5 > Q1 > GND
flow 5V > BZ1 > Q1 > GND`}},{id:`timer`,group:`analog`,lesson:`analog/oscillators-555`,title:{zh:`555 每秒闪一次`,en:`555 blinking once a second`},parts:`net 9V power
R1 resistor 10kΩ  1:9V 2:dis
R2 resistor 68kΩ  1:dis 2:cap
C1 electrolytic 10µF  +:cap -:GND
U1 chip NE555  DIS:dis THR:cap TRIG:cap | OUT:OUT VCC:9V RST:9V CTRL:ctl GND:GND
C2 capacitor 10nF  1:ctl 2:GND
R3 resistor 470Ω  1:OUT 2:n1
D1 led red  a:n1 k:GND`,steps:{zh:`step 充电 [R1 R2 C1]: C1 经 R1、R2 充电，这段时间 OUT 是高，灯亮
flow 9V > R1 > R2 > C1 > GND
flow U1 > R3 > D1 > GND
step 放电 [R2 C1 U1]: 充到 6 V，555 翻转，C1 经 R2 从 DIS 脚放电，灯灭
flow C1 > R2 > U1 > GND
step 算周期 [R1 R2 C1]: 0.693 × (10 + 2 × 68) kΩ × 10 µF ≈ 1 s`,en:`step Charging [R1 R2 C1]: C1 charges through R1 and R2; meanwhile OUT is high and the LED is lit
flow 9V > R1 > R2 > C1 > GND
flow U1 > R3 > D1 > GND
step Discharging [R2 C1 U1]: at 6 V the 555 flips, C1 empties through R2 into the DIS pin, and the LED is dark
flow C1 > R2 > U1 > GND
step The period [R1 R2 C1]: 0.693 × (10 + 2 × 68) kΩ × 10 µF ≈ 1 s`}},{id:`astable`,group:`analog`,lesson:`analog/oscillators-555`,title:{zh:`两个三极管轮流闪灯`,en:`Two transistors blinking in turn`},parts:`net 5V power
R1 resistor 470Ω  1:5V 2:n1
D1 led red  a:n1 k:c1
Q1 npn S8050  b:b1 c:c1 e:GND
R3 resistor 47kΩ  1:5V 2:b1
R4 resistor 47kΩ  1:5V 2:b2
C1 electrolytic 10µF  +:c1 -:b2
C2 electrolytic 10µF  +:c2 -:b1
R2 resistor 470Ω  1:5V 2:n2
D2 led green  a:n2 k:c2
Q2 npn S8050  b:b2 c:c2 e:GND`,steps:{zh:`step 左边亮 [R1 D1 Q1]: Q1 导通，D1 亮；它把 C1 左端拉低，C1 右端跟着变负，Q2 被关住
flow 5V > R1 > D1 > Q1 > GND
step 等待 [R4 C1]: C1 经 R4 慢慢充回来，约 0.33 秒后 Q2 的基极到了 0.7 V
flow 5V > R4 > C1 > Q1 > GND
step 换边 [R2 D2 Q2 C2]: Q2 导通，D2 亮，C2 又把 Q1 关住，如此往复
flow 5V > R2 > D2 > Q2 > GND`,en:`step Left on [R1 D1 Q1]: Q1 conducts and D1 is lit; it pulls C1's left end down, the right end goes negative, and Q2 is held off
flow 5V > R1 > D1 > Q1 > GND
step Waiting [R4 C1]: C1 slowly charges back through R4; after about 0.33 s Q2's base reaches 0.7 V
flow 5V > R4 > C1 > Q1 > GND
step Trading places [R2 D2 Q2 C2]: Q2 conducts, D2 is lit, C2 now holds Q1 off, and so on
flow 5V > R2 > D2 > Q2 > GND`}},{id:`rectifier`,group:`power`,lesson:`power/rectifiers`,title:{zh:`桥式整流加 7805`,en:`Bridge rectifier and 7805`},parts:`net DC power
net 5V power
V1 ac 9V  1:AC1 2:AC2
D1 diode 1N4007  a:AC1 k:DC
D2 diode 1N4007  a:AC2 k:DC
D3 diode 1N4007  a:GND k:AC1
D4 diode 1N4007  a:GND k:AC2
C1 electrolytic 1000µF  +:DC -:GND
U1 reg 7805  IN:DC GND:GND | OUT:5V
C2 capacitor 100nF  1:5V 2:GND
RL resistor 100Ω "负载"  1:5V 2:GND`,steps:{zh:`step 正半周 [V1 D1 D4]: AC1 高，电流走 D1 出去，从 D4 回来
flow V1 > D1 > C1 > GND > D4 > V1
step 负半周 [V1 D2 D3]: AC2 高，换成 D2 出去、D3 回来，流过 C1 的方向没变
flow V1 > D2 > C1 > GND > D3 > V1
step 稳压 [C1 U1 C2 RL]: C1 填平波谷，U1 再稳成 5 V
flow DC > U1 > RL > GND`,en:`step One half [V1 D1 D4]: AC1 is high: the current leaves through D1 and comes back through D4
flow V1 > D1 > C1 > GND > D4 > V1
step The other half [V1 D2 D3]: AC2 is high: out through D2, back through D3, and still the same way through C1
flow V1 > D2 > C1 > GND > D3 > V1
step Regulate [C1 U1 C2 RL]: C1 fills in the dips, then U1 holds it at 5 V
flow DC > U1 > RL > GND`}},{id:`reverse`,group:`power`,lesson:`schematics/common-blocks`,title:{zh:`MOSFET 防反接`,en:`Reverse-polarity protection with a MOSFET`},parts:`net VBAT power
net VOUT output
Q1 pmos AO3401  d:VBAT g:gate s:VOUT
R1 resistor 100kΩ  1:gate 2:GND
D1 zener 10V  k:VOUT a:gate
RL resistor 100Ω "负载"  1:VOUT 2:GND`,steps:{zh:`step 接对 [Q1 R1]: 体二极管先通，源极有了电压；栅极被 R1 拉到地，Q1 完全导通，压降只有几十毫伏
flow VBAT > Q1 > RL > GND
step 接反 [Q1]: VBAT 变负，体二极管反偏，沟道也不通，后面的电路没有电流
step 保护栅极 [D1]: 电池电压高时，D1 把栅源电压限制在 10 V 以内`,en:`step Right way round [Q1 R1]: the body diode conducts first and gives the source its voltage; R1 holds the gate at ground, so Q1 turns fully on and drops only tens of millivolts
flow VBAT > Q1 > RL > GND
step Reversed [Q1]: VBAT is negative, the body diode is reverse biased and the channel is off, so nothing flows
step Guard the gate [D1]: with a higher battery voltage, D1 keeps gate to source within 10 V`}},{id:`levelshift`,group:`mcu`,lesson:`schematics/common-blocks`,title:{zh:`3.3 V 和 5 V 互转`,en:`Between 3.3 V and 5 V`},parts:`net 3V3 power
net 5V power
net LV input
net HV output
R1 resistor 10kΩ  1:3V3 2:LV
Q1 nmos BSS138  g:3V3 s:LV d:HV
R2 resistor 10kΩ  1:5V 2:HV`,steps:{zh:`step 空闲 [R1 R2]: 两边都没人拉低，各自被上拉到自己的电源
step 低压侧拉低 [Q1 R2 LV]: LV 被拉到地，栅源之间有 3.3 V，Q1 导通，HV 跟着变低
flow 5V > R2 > Q1 > LV
step 高压侧拉低 [Q1 R1 HV]: HV 被拉到地，先经体二极管把 LV 带低，Q1 随即导通
flow 3V3 > R1 > Q1 > HV`,en:`step Idle [R1 R2]: nobody pulls low, and each side is pulled up to its own supply
step Low side pulls down [Q1 R2 LV]: LV is at ground, gate to source is 3.3 V, Q1 conducts and HV follows it down
flow 5V > R2 > Q1 > LV
step High side pulls down [Q1 R1 HV]: HV is at ground; the body diode takes LV down with it, and then Q1 conducts
flow 3V3 > R1 > Q1 > HV`}},{id:`autoreset`,group:`mcu`,lesson:`boards/esp32-devkitc`,title:{zh:`ESP32 自动下载`,en:`ESP32 auto-program`},parts:`net DTR input
net RTS input
net EN output
net IO0 output
R1 resistor 10kΩ  1:DTR 2:b1
Q1 npn S8050  b:b1 c:EN e:RTS
R2 resistor 10kΩ  1:RTS 2:b2
Q2 npn S8050  b:b2 c:IO0 e:DTR`,steps:{zh:`step 复位 [R1 Q1 EN]: DTR 高、RTS 低，Q1 导通，EN 被拉低，芯片复位
flow DTR > R1 > Q1 > RTS
step 进下载 [R2 Q2 IO0]: 接着 RTS 高、DTR 低，EN 放开，IO0 被拉低，芯片醒来就进下载模式
flow RTS > R2 > Q2 > DTR
step 互锁 [Q1 Q2]: 两根线同高或同低时，两只三极管都不通，打开串口不会误触发`,en:`step Reset [R1 Q1 EN]: DTR high, RTS low: Q1 conducts, EN is pulled low and the chip resets
flow DTR > R1 > Q1 > RTS
step Into the bootloader [R2 Q2 IO0]: then RTS high, DTR low: EN is released, IO0 is pulled low, and the chip wakes up in download mode
flow RTS > R2 > Q2 > DTR
step Interlock [Q1 Q2]: with both lines high or both low neither transistor conducts, so opening the port does nothing`}},{id:`esp32`,group:`mcu`,lesson:`boards/esp32-devkitc`,title:{zh:`ESP32-C3 小系统，带传感器`,en:`A small ESP32-C3 board with a sensor`},parts:`net 5V power
net 3V3 power
block 供电
J1 conn USB-C  VBUS:VBUS D+:USB_DP D-:USB_DM CC1:cc1 CC2:cc2 GND:GND
R1 resistor 5.1kΩ  1:cc1 2:GND
R2 resistor 5.1kΩ  1:cc2 2:GND
F1 fuse 500mA  1:VBUS 2:5V
C1 capacitor 10µF  1:5V 2:GND
U1 reg AMS1117-3.3  IN:5V GND:GND | OUT:3V3
C2 capacitor 22µF  1:3V3 2:GND
block 单片机
U2 chip ESP32-C3  EN:EN IO9:BOOT IO18:USB_DM IO19:USB_DP | IO3:LED IO10:BTN IO4:SDA IO5:SCL 3V3:3V3 GND:GND
C4 capacitor 100nF  1:3V3 2:GND
C5 capacitor 10µF  1:3V3 2:GND
block 复位和下载
R3 resistor 10kΩ  1:3V3 2:EN
SW1 button  1:EN 2:GND
C6 capacitor 1µF  1:EN 2:GND
R4 resistor 10kΩ  1:3V3 2:BOOT
SW2 button  1:BOOT 2:GND
block 按键和灯
R5 resistor 10kΩ  1:3V3 2:BTN
SW3 button  1:BTN 2:GND
C7 capacitor 100nF  1:BTN 2:GND
R6 resistor 1kΩ  1:LED 2:n1
D1 led red  a:n1 k:GND
block 温湿度传感器
R7 resistor 4.7kΩ  1:3V3 2:SDA
R8 resistor 4.7kΩ  1:3V3 2:SCL
U3 chip AHT20  SDA:SDA SCL:SCL VDD:3V3 GND:GND
C8 capacitor 100nF  1:3V3 2:GND`,steps:{zh:`step 供电 [供电]: USB 的 5 V 过保险丝，U1 稳成 3.3 V，送到每个写着 3V3 的地方
flow J1 > F1 > U1 > 3V3 > U2 > GND
step 复位 [R3 SW1 C6 EN]: 上电时 C6 让 EN 慢一点变高，电源稳了芯片才启动；按 SW1 是手动复位
flow 3V3 > R3 > C6 > GND
step 按键 [R5 SW3 BTN]: 按下时电流经 R5 流到地，IO10 读到 0
flow 3V3 > R5 > SW3 > GND
step 点灯 [LED R6 D1]: IO3 输出高电平，约 1.3 mA 经 R6 点亮 D1
flow U2 > LED > R6 > D1 > GND
step 读传感器 [SDA SCL R7 R8 U3]: 两根线从单片机连到传感器，空闲时被 R7、R8 拉高
flow U2 > SDA > U3`,en:`step Power [供电]: the 5 V from USB goes through the fuse, U1 makes 3.3 V of it, and that reaches every 3V3
flow J1 > F1 > U1 > 3V3 > U2 > GND
step Reset [R3 SW1 C6 EN]: at power-up C6 lets EN rise slowly, so the chip starts once the supply has settled; SW1 resets by hand
flow 3V3 > R3 > C6 > GND
step Button [R5 SW3 BTN]: pressed, the current runs through R5 to ground and IO10 reads 0
flow 3V3 > R5 > SW3 > GND
step LED [LED R6 D1]: IO3 goes high and about 1.3 mA through R6 lights D1
flow U2 > LED > R6 > D1 > GND
step Sensor [SDA SCL R7 R8 U3]: two lines run from the chip to the sensor; when idle, R7 and R8 pull them high
flow U2 > SDA > U3`}}],M=[[`复位和下载`,`Reset and boot`],[`按键和灯`,`Button and LED`],[`温湿度传感器`,`Humidity sensor`],[`单片机`,`Microcontroller`],[`供电`,`Power`],[`负载`,`load`],[`上拉`,`pull-up`]],N=(e,t)=>t===`en`?M.reduce((e,[t,n])=>e.replaceAll(t,n),e):e;j.map(e=>e.id);function P(e){return j.map(t=>({id:t.id,group:t.group,lesson:t.lesson,title:t.title[e],source:`title ${t.title[e]}\n${N(t.parts,e)}\n${N(t.steps[e],e)}`}))}var F=e(),I={zh:{title:`电路台`,info:`和助教说你想要什么电路，或者想改哪里，它画在这里。点元件或连线，看它连着谁；按步骤，看电流怎么走。`,pick:`常用电路`,ask:`让助教画`,older:`上一张`,newer:`下一张`,lesson:`讲它的课`,code:`代码`,drawn:`助教画的`,groups:{start:`入门`,drive:`驱动负载`,analog:`模拟`,power:`电源`,mcu:`单片机`}},en:{title:`Circuits`,info:`Tell the tutor what circuit you want, or what to change, and it is drawn here. Press a part or a wire to see what it joins; take the steps to watch the current.`,pick:`Common circuits`,ask:`Ask the tutor`,older:`Previous drawing`,newer:`Next drawing`,lesson:`The lesson`,code:`Code`,drawn:`From the tutor`,groups:{start:`First steps`,drive:`Driving loads`,analog:`Analog`,power:`Power`,mcu:`Microcontrollers`}}},L=`relay`;function R(){let e=i(I),t=a(),n=o(),{tutor:r}=s(),[O,j]=_(),{drawn:M,shown:N}=D(),[R,z]=A.useState(!1),B=A.useMemo(()=>P(t),[t]),V=O.get(`c`),H=B.find(e=>e.id===V)??B.find(e=>e.id===L),U=N===null?void 0:M[N],W=U?.source??H.source,G=w(W),K=U?void 0:g.find(e=>e.key===H.lesson),q=e=>{T.go(null),j({c:e},{replace:!0,preventScrollReset:!0}),z(!1)},J=Object.keys(e.groups);return(0,F.jsxs)(l,{width:`full`,fill:!0,className:`pb-4 max-sm:pb-3`,children:[(0,F.jsx)(c,{title:e.title,info:e.info,className:`mb-3`,actions:(0,F.jsxs)(F.Fragment,{children:[(0,F.jsxs)(S,{open:R,onOpenChange:z,children:[(0,F.jsx)(x,{asChild:!0,children:(0,F.jsxs)(u,{children:[e.pick,(0,F.jsx)(v,{})]})}),(0,F.jsx)(C,{align:`end`,className:`max-h-[70dvh] w-72 overflow-y-auto p-1.5`,children:J.map(t=>(0,F.jsxs)(`div`,{role:`group`,"aria-label":e.groups[t],className:`mb-1 last:mb-0`,children:[(0,F.jsx)(`p`,{className:`px-2 py-1 text-caption text-muted-foreground`,children:e.groups[t]}),B.filter(e=>e.group===t).map(e=>(0,F.jsx)(`button`,{type:`button`,"aria-current":!U&&e.id===H.id||void 0,onClick:()=>q(e.id),className:`block w-full rounded-md px-2 py-1.5 text-left text-body outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring aria-[current]:bg-pressed`,children:e.title},e.id))]},t))})]}),r&&(0,F.jsxs)(u,{variant:`primary`,onClick:()=>r.open(),children:[(0,F.jsx)(k,{}),e.ask]})]})}),(0,F.jsxs)(`section`,{"aria-label":G.title,className:`flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border`,children:[(0,F.jsxs)(`div`,{className:`flex min-h-10 items-center gap-2 border-b py-1 pr-1.5 pl-3`,children:[(0,F.jsx)(`h2`,{className:`min-w-0 truncate text-body font-medium`,children:G.title}),U&&(0,F.jsx)(`span`,{className:`shrink-0 text-caption text-muted-foreground`,children:e.drawn}),(0,F.jsx)(`span`,{className:`flex-1`}),K&&(0,F.jsxs)(h,{to:n(p(K.key)),className:`flex shrink-0 items-center gap-1 rounded-sm text-small text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring`,title:f(K.key,K.lesson,t).title,children:[e.lesson,(0,F.jsx)(m,{className:`size-3.5`})]}),M.length>0&&(0,F.jsxs)(F.Fragment,{children:[(0,F.jsx)(d,{label:e.older,size:`icon-sm`,disabled:N===0,onClick:()=>T.go(N===null?M.length-1:N-1),children:(0,F.jsx)(y,{})}),(0,F.jsx)(d,{label:e.newer,size:`icon-sm`,disabled:N===null||N>=M.length-1,onClick:()=>T.go(N+1),children:(0,F.jsx)(b,{})})]})]}),(0,F.jsx)(E,{circuit:G,changes:U?.changes,ai:!!U,className:`flex-1`},U?`tutor`:H.id),(0,F.jsxs)(`details`,{className:`shrink-0 border-t`,children:[(0,F.jsx)(`summary`,{className:`cursor-pointer px-3 py-1.5 text-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`,children:e.code}),(0,F.jsx)(`pre`,{className:`max-h-48 overflow-auto border-t bg-sunken px-3 py-2 text-caption whitespace-pre`,children:W})]})]})]})}export{R as BenchPage};