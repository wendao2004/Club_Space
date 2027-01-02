import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{c as n,s as r}from"./kit-Bnu6acb5.js";import{a as i,c as a,i as o,n as s,o as c,r as l,s as u,t as d}from"./McuWalk-CcdhNYA7.js";var f=e();function p(e){let p={a:`a`,h2:`h2`,li:`li`,ol:`ol`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Note:m,Quiz:g}=p;return m||h(`Note`,!0),g||h(`Quiz`,!0),(0,f.jsxs)(f.Fragment,{children:[(0,f.jsx)(p.p,{children:`前面的课讲的都是一个个零件和单元电路。这一课拿一块真实的开源板子来拆：Arduino Uno（Rev3），全世界用得最多的单片机开发板。它的原理图公开，一页纸就画得下。`}),`
`,(0,f.jsxs)(p.p,{children:[`拆的办法和`,(0,f.jsx)(p.a,{href:`/learn/schematics/reading-schematics`,children:`原理图怎么读`}),`里讲的一样：按功能分块，一块一块读。每一块都走同样四步：`]}),`
`,(0,f.jsxs)(p.ol,{children:[`
`,(0,f.jsxs)(p.li,{children:[(0,f.jsx)(p.strong,{children:`先猜`}),`：读之前先回答一个问题，猜错了也没关系。`]}),`
`,(0,f.jsxs)(p.li,{children:[(0,f.jsx)(p.strong,{children:`读图`}),`：按「下一步」，相关的元件亮起来，旁边一句话说它为什么在那儿。`]}),`
`,(0,f.jsxs)(p.li,{children:[(0,f.jsx)(p.strong,{children:`动手`}),`：有的块配一个小实验，自己拨一拨。`]}),`
`,(0,f.jsxs)(p.li,{children:[(0,f.jsx)(p.strong,{children:`对照原图`}),`：到官方原理图上找到同一块，练习从简化图回到真图纸。`]}),`
`]}),`
`,(0,f.jsx)(p.p,{children:`下面是整块板子的框图，点一块就跳到那一节。`}),`
`,(0,f.jsx)(a,{}),`
`,(0,f.jsx)(p.h2,{children:`电源：USB 和适配器谁说了算`}),`
`,(0,f.jsx)(p.p,{children:`Uno 有两个电源入口：USB 口和 DC 插座。两个同时插上会怎样？`}),`
`,(0,f.jsx)(r,{question:`USB 插着电脑，DC 插座同时插着一个 9 V 适配器。板子上的 5 V 由谁供？`,options:[`USB`,`9 V 适配器`,`两路一起供`],answer:1,explain:`适配器。往下读：板上有一个比较器盯着适配器那一路的电压，够高就把 USB 那一路断开。`,hints:[`USB 要先过开关 T1 才到 +5V。T1 归一个比较器管，它盯着的是哪一路？`,``,`两个电源直接并在一起会互相倒灌，所以 USB 那一路串了一只开关。想想它什么时候断开。`]}),`
`,(0,f.jsx)(u,{}),`
`,(0,f.jsx)(p.p,{children:`判断的门槛是 VIN 6.6 V，换算到适配器还要加上 D1 的压降，大约 7.4 V。自己拨一下：适配器从 5 V 往上调，看比较器在哪儿翻转。`}),`
`,(0,f.jsx)(c,{}),`
`,(0,f.jsx)(n,{href:`https://docs.arduino.cc/resources/schematics/A000066-schematics.pdf`,children:(0,f.jsx)(p.p,{children:`在官方原理图（一页 A3）上找：DC 插座、D1、U1 在 5A–7B 区；比较器 U5A、分压电阻 RN1 和 T1 在 2A–3B 区；USB 口和保险丝 F1 在 1D–2D 区。`})}),`
`,(0,f.jsx)(p.h2,{children:`L 灯：运放的另一半`}),`
`,(0,f.jsx)(r,{question:`程序里从来没碰过 D13。板上那颗 L 灯会怎样？`,options:[`说不准，可能微微亮着`,`一定灭着`,`一定亮着`],answer:0,explain:`说不准。D13 没设成输出时是悬空的，而 L 灯前面隔着一个运放跟随器，输入一飘，输出就跟着飘。`,hints:[``,`没设成输出的引脚是输入，不会主动拉低。D13 上有下拉吗？L 灯前面又接着什么？`,`要一定亮，得有东西把 D13 稳稳拉高。程序没碰过它，它只是个输入脚，谁在拉它？`]}),`
`,(0,f.jsx)(i,{}),`
`,(0,f.jsx)(p.h2,{children:`USB 转串口：板上的第二颗单片机`}),`
`,(0,f.jsx)(r,{question:`一个 GPS 模块的 TX 接在 Uno 的 D0 上，一刻不停地发数据。这时从电脑下载程序会怎样？`,options:[`没影响`,`会烧坏电脑的 USB 口`,`很可能失败`],answer:2,explain:`很可能失败。D0 也是 USB 转串口芯片送数据进来的那根线，而它隔着一只 1 kΩ 电阻，抢不过直接驱动 D0 的 GPS 模块。`,hints:[`D0 不只是排针上的脚，USB 转串口芯片也往这根线送数据。两边同时驱动一根线会怎样？`,`D0 和电脑之间隔着 16U2 和 1 kΩ 电阻，电流大不起来。吃亏的是硬件还是数据？`,``]}),`
`,(0,f.jsx)(o,{}),`
`,(0,f.jsx)(n,{href:`https://docs.arduino.cc/resources/schematics/A000066-schematics.pdf`,children:(0,f.jsx)(p.p,{children:`16U2（位号 U3）在 3C–4E 区，它的晶振 Y1 在 2D 区；USB 口、22 Ω 电阻和 ESD 器件 Z1、Z2 在 1D–2D 区；串口的 1 kΩ（RN4）在 6E 区。`})}),`
`,(0,f.jsx)(p.h2,{children:`自动复位：一只 100 nF 电容`}),`
`,(0,f.jsx)(r,{question:`程序正在跑，你在 Arduino IDE 里打开了串口监视器。程序会怎样？`,options:[`接着跑`,`从头开始跑`,`停住不动`],answer:1,explain:`从头开始。电脑打开串口时 DTR 落下，328P 被复位一次。这是为了下载程序时不用手按复位键，代价是每次打开串口监视器，程序都会重启。`,hints:[`打开串口时，电脑会动一下 DTR 线。在 Uno 上，DTR 经电容接到了 328P 的哪个脚？`,``,`停住得有东西一直拉着它。打开串口只让 DTR 落下一次，经过的又是一只电容，电容只传变化。`]}),`
`,(0,f.jsx)(l,{}),`
`,(0,f.jsx)(p.p,{children:`复位脉冲有多长，全看 RN1D 和 C5 的时间常数。换一只电容、拆掉 D2，看 RESET 脚上的电压：`}),`
`,(0,f.jsx)(s,{}),`
`,(0,f.jsx)(p.h2,{children:`主芯片：ATmega328P`}),`
`,(0,f.jsx)(d,{}),`
`,(0,f.jsx)(n,{href:`https://docs.arduino.cc/resources/schematics/A000066-schematics.pdf`,children:(0,f.jsx)(p.p,{children:`328P（位号 ZU4）在 6D–6E 区；谐振器和 AVCC 的 L2、C10 在 5D 区；自动复位电容、D2 和复位键在 5C 区。`})}),`
`,(0,f.jsx)(p.h2,{children:`排针：引脚都去了哪`}),`
`,(0,f.jsxs)(p.table,{children:[(0,f.jsx)(p.thead,{children:(0,f.jsxs)(p.tr,{children:[(0,f.jsx)(p.th,{children:`排针`}),(0,f.jsx)(p.th,{children:`引脚`}),(0,f.jsx)(p.th,{children:`读图时注意`})]})}),(0,f.jsxs)(p.tbody,{children:[(0,f.jsxs)(p.tr,{children:[(0,f.jsx)(p.td,{children:`电源`}),(0,f.jsx)(p.td,{children:`IOREF、RESET、3V3、5V、GND、VIN`}),(0,f.jsx)(p.td,{children:`IOREF 直接接 5 V，告诉扩展板「这块是 5 V 逻辑」；3V3 最多给 50 mA；VIN 在 D1 后面，从这里接电没有防反接`})]}),(0,f.jsxs)(p.tr,{children:[(0,f.jsx)(p.td,{children:`数字`}),(0,f.jsx)(p.td,{children:`D0–D13`}),(0,f.jsx)(p.td,{children:`D0、D1 被 USB 转串口占着；3、5、6、9、10、11 能输出 PWM；D10–D13 是 SPI，D13 还带着 L 灯`})]}),(0,f.jsxs)(p.tr,{children:[(0,f.jsx)(p.td,{children:`模拟`}),(0,f.jsx)(p.td,{children:`A0–A5`}),(0,f.jsx)(p.td,{children:`进 ADC；A4、A5 同时是 I²C 的 SDA、SCL`})]}),(0,f.jsxs)(p.tr,{children:[(0,f.jsx)(p.td,{children:`AREF 旁边`}),(0,f.jsx)(p.td,{children:`SDA、SCL`}),(0,f.jsx)(p.td,{children:`和 A4、A5 是同一组线，为了扩展板好插又引了一遍`})]}),(0,f.jsxs)(p.tr,{children:[(0,f.jsx)(p.td,{children:`ICSP`}),(0,f.jsx)(p.td,{children:`6 针`}),(0,f.jsx)(p.td,{children:`不经过 bootloader、直接给 328P 烧程序；靠近 USB 口的另一组是给 16U2 用的`})]})]})]}),`
`,(0,f.jsxs)(p.p,{children:[`每个 I/O 脚最多 20 mA，绝对不能超过 40 mA，见`,(0,f.jsx)(p.a,{href:`/learn/mcu/gpio`,children:`单片机与 GPIO`}),`。`]}),`
`,(0,f.jsx)(g,{question:`排针上 AREF 旁边那两个 SDA、SCL，和 A4、A5 是什么关系？`,options:[`同一组线，换个位置又引出来一遍`,`另外一组 I²C`,`只在 3.3 V 扩展板上用`],answer:0,explain:`同一组线。原理图上它们挂着同样的网络名，在板上就是连在一起的：用了 A4、A5 当模拟输入，就不能再用 I²C。`,hints:[``,`328P 只有一组硬件 I²C。看看原理图上这两个脚挂的网络名，和 A4、A5 比一比。`,`SDA、SCL 和扩展板几伏无关，Uno 的 IOREF 也接的是 5 V。它们来自芯片的哪两个脚？`]}),`
`,(0,f.jsx)(p.h2,{children:`改一改`}),`
`,(0,f.jsx)(p.p,{children:`读懂一块板子，最好的检验是想象改动它会怎样。`}),`
`,(0,f.jsx)(g,{question:`想用一节 3.7 V 锂电池给 Uno 供电，接到 VIN 脚上行不行？`,options:[`行，VIN 什么电压都能接`,`行，比较器会自动切换到电池`,`不行：VIN 后面是 5 V 线性稳压器，3.7 V 不够它稳出 5 V`],answer:2,explain:`不行。U1 至少要比输出高 1 V 左右才稳得住，3.7 V 进去，+5V 只剩不到 3 V，328P 在 16 MHz 下跑不稳。要么先用升压模块升到 5 V 接 5V 脚，要么换一块 3.3 V 的板子，比如下一课拆的 Raspberry Pi Pico，它的升降压电源 1.8–5.5 V 都能用。`,hints:[`VIN 后面接着 5 V 的线性稳压器 U1。线性稳压器的输入至少要比输出高多少？`,`比较器只管断不断开 USB，门槛是 VIN 超过 6.6 V。3.7 V 够得着这个门槛吗？`,``]}),`
`,(0,f.jsx)(p.h2,{children:`小结`}),`
`,(0,f.jsxs)(p.ul,{children:[`
`,(0,f.jsx)(p.li,{children:`两路电源靠一个比较器选：VIN 超过 6.6 V（适配器约 7.4 V 以上）时 P-MOS 断开 USB，适配器优先。`}),`
`,(0,f.jsx)(p.li,{children:`板上有两颗单片机：16U2 把 USB 翻译成串口，328P 跑你的程序；D0、D1 被串口占着。`}),`
`,(0,f.jsx)(p.li,{children:`打开串口会复位 328P：DTR 经 100 nF 电容送一个下降沿到 RESET，10 kΩ 让它约 1 ms 后回来，D2 挡住回来时的过冲。`}),`
`,(0,f.jsx)(p.li,{children:`L 灯隔着一个运放跟随器，免得拖累 SPI 时钟线。`}),`
`,(0,f.jsx)(p.li,{children:`328P 的最小系统只有谐振器、去耦电容、AVCC 滤波和复位，前面的课全讲过。`}),`
`]}),`
`,(0,f.jsx)(m,{title:`图从哪来`,children:(0,f.jsxs)(p.p,{children:[`这一课的电路图按 Arduino UNO Rev3 的官方原理图（UNO-TH_Rev3e）改绘、简化，原图由 Arduino 以 `,(0,f.jsx)(p.a,{href:`https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans`,children:`CC BY-SA 4.0`}),` 发布，这一课里的电路图也按同一许可证发布。开头的立体板子用的是同一套设计里的板图文件（UNO-TH_Rev3e.brd）：板形、走线、焊盘和丝印都照原样，同样按 CC BY-SA 4.0 发布。Arduino 是 Arduino SA 的商标。`]})})]})}function m(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,f.jsx)(n,{...e,children:(0,f.jsx)(p,{...e})}):p(e)}function h(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{m as default};