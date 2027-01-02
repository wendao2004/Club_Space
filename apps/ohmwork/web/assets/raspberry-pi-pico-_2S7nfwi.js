import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{c as n,s as r}from"./kit-Bnu6acb5.js";import{a as i,c as a,i as o,l as s,n as c,o as l,r as u,s as d,t as f}from"./UsbWalk-ChbuXmvy.js";var p=e();function m(e){let m={a:`a`,h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Note:h,Quiz:_,Warn:v}=m;return h||g(`Note`,!0),_||g(`Quiz`,!0),v||g(`Warn`,!0),(0,p.jsxs)(p.Fragment,{children:[(0,p.jsxs)(m.p,{children:[(0,p.jsx)(m.a,{href:`/learn/boards/arduino-uno`,children:`上一课`}),`拆了 Arduino Uno。这一课拆另一块原理图公开的板子：Raspberry Pi Pico（Rev3），主芯片是树莓派自己做的 RP2040。拆法一样：每一块先猜，再按「下一步」读图，有的配一个实验，最后到官方原理图上找到它。`]}),`
`,(0,p.jsx)(m.p,{children:`和 Uno 比，有三处思路不一样，读图时留意：`}),`
`,(0,p.jsxs)(m.ul,{children:[`
`,(0,p.jsxs)(m.li,{children:[(0,p.jsx)(m.strong,{children:`3.3 V 的芯片`}),`：RP2040 的引脚都是 3.3 V，板上没有稳压的 5 V。`]}),`
`,(0,p.jsxs)(m.li,{children:[(0,p.jsx)(m.strong,{children:`程序放在外面`}),`：RP2040 里没有存程序的闪存，程序在旁边一颗 2 MB 的闪存芯片里。`]}),`
`,(0,p.jsxs)(m.li,{children:[(0,p.jsx)(m.strong,{children:`升降压电源`}),`：一颗 RT6150 从 1.8–5.5 V 都能稳出 3.3 V，USB、一节锂电池、三节 AA 电池都能直接用。`]}),`
`]}),`
`,(0,p.jsx)(m.p,{children:`下面是整块板子的框图，点一块就跳到那一节。`}),`
`,(0,p.jsx)(s,{}),`
`,(0,p.jsx)(m.h2,{children:`电源：一颗升降压芯片`}),`
`,(0,p.jsx)(m.p,{children:`Uno 用线性稳压器把 7–12 V 降成 5 V。Pico 换了一种做法。`}),`
`,(0,p.jsx)(r,{question:`一节锂电池接在 VSYS 上，从充满的 4.2 V 一直用到 3.0 V。板上的 3V3 会怎样？`,options:[`跟着从 4.2 V 降到 3.0 V`,`一直是 3.3 V`,`降到 3.3 V 以下就断电`],answer:1,explain:`一直是 3.3 V。U2 是一颗升降压芯片：VSYS 比 3.3 V 高时降压，比 3.3 V 低时升压。`,hints:[`VSYS 和 3V3 之间隔着稳压芯片 U2，它的输出不是直接跟着输入走的。`,``,`输入一低于输出就稳不住，那是只会降压的 LDO。看看开头说的 U2 能接受多宽的输入。`]}),`
`,(0,p.jsx)(a,{}),`
`,(0,p.jsx)(m.p,{children:`VSYS 能接 1.8–5.5 V。点「一节锂电池」，再把 VSYS 慢慢往下拖，就是电池一点点用完的过程：看 U2 在哪儿从降压换成升压，3V3 又有没有动。`}),`
`,(0,p.jsx)(d,{}),`
`,(0,p.jsx)(m.p,{children:`实验里的「ADC3 读到」是下一块的内容：板子一直在量自己的 VSYS。`}),`
`,(0,p.jsx)(v,{title:`电池和 USB 别直接并在一起`,children:(0,p.jsx)(m.p,{children:`D1 只挡住 VSYS 往 USB 口倒流，挡不住反方向。电池直接接在 VSYS 上又插着 USB，VBUS 会经 D1 直接往电池里灌电，锂电池这样充电很危险。数据手册给了两个办法：电池先串一只肖特基二极管再接 VSYS，两路谁电压高谁供电；或者用一只 P 沟道 MOSFET（如 DMG2305UX），栅极接 VBUS，插着 USB 时它把电池断开。`})}),`
`,(0,p.jsx)(n,{href:`https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf`,children:(0,p.jsx)(m.p,{children:`在 Pico 数据手册附录 B 的原理图（印刷页第 25 页）上找：J1、D1、U2 RT6150、L1、C1、C2，以及 EN 上的 R2、PS 上的 R8。第 20 页的图 15 是同一条电源链路的简图，第 21–22 页讲电池和 USB 怎么安全地接在一起。`})}),`
`,(0,p.jsx)(m.h2,{children:`电压检测：板子量自己`}),`
`,(0,p.jsx)(r,{question:`想在程序里知道电池还剩多少电，该读 Pico 的哪个脚？`,options:[`GPIO29（ADC3）`,`GPIO24`,`3V3_EN`],answer:0,explain:`GPIO29，也就是 ADC 的第 3 路。它读到的是 VSYS 的三分之一，乘 3 就是电池电压。GPIO24 只告诉你插没插 USB。`,hints:[``,`GPIO24 只分高低，看的是 VBUS，也就是插没插 USB。电量得用能读出数值的脚来量。`,`3V3_EN 接地就关掉整块板子，它是个开关，不是测量用的。哪几个脚接到了 ADC 上？`]}),`
`,(0,p.jsx)(l,{}),`
`,(0,p.jsx)(m.p,{children:`回到上面的实验，把 VSYS 拖到 5.5 V：ADC3 读到 1.83 V，还在 ADC 的 3.3 V 量程以内。这就是要分成三分之一的原因。`}),`
`,(0,p.jsx)(n,{href:`https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf`,children:(0,p.jsx)(m.p,{children:`在原理图上找 VBUS 和 GPIO24 之间的 R10、R1，以及 VSYS 和 GPIO29 之间的 R5、R6、C3、Q1。`})}),`
`,(0,p.jsx)(m.h2,{children:`芯片供电：1.1 V 从哪来`}),`
`,(0,p.jsx)(r,{question:`RP2040 的数字核心用 1.1 V。Pico 板上有几颗稳压芯片？`,options:[`两颗，3.3 V 和 1.1 V 各一颗`,`三颗`,`一颗，就是 U2`],answer:2,explain:`一颗。1.1 V 由 RP2040 片内的稳压器做，板上只给它 3.3 V。`,hints:[`1.1 V 不一定要板上另放一颗芯片。看看 RP2040 有没有名字带 VREG 的引脚。`,`开头说过板上没有稳压的 5 V。除了 3V3，只剩核心要的 1.1 V，第三颗管什么？`,``]}),`
`,(0,p.jsx)(i,{}),`
`,(0,p.jsx)(n,{href:`https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf`,children:(0,p.jsx)(m.p,{children:`找 RP2040 的 VREG_VIN（44 脚）、VREG_VOUT（45 脚）和 DVDD（23、50 脚），旁边是 C9、C11、C12、C14；ADC_AVDD（43 脚）上的 R7、R9、C13 连着 ADC_VREF 网络。`})}),`
`,(0,p.jsx)(m.h2,{children:`时钟：12 MHz 晶振`}),`
`,(0,p.jsx)(r,{question:`晶振 X1 要求 10 pF 的负载电容，它两头各接一只电容到地。这两只该选多大？`,options:[`各 15 pF`,`各 5 pF`,`各 10 pF`],answer:0,explain:`各 15 pF。对晶振来说两只是串联的，15 pF 和 15 pF 串联是 7.5 pF，再加上约 3 pF 的杂散电容，正好 10 pF 上下。`,hints:[``,`把 10 pF 平分成两只，是当成并联来算了。对晶振来说两只是串联的，串联后比单只还小。`,`负载电容是晶振两端看到的总电容。两只 10 pF 串联是多少？再加上杂散电容算算。`]}),`
`,(0,p.jsx)(o,{}),`
`,(0,p.jsx)(n,{href:`https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf`,children:(0,p.jsx)(m.p,{children:`找 X1、C16、C17、R14 和标着 NO-FIT 的 R15，它们接在 RP2040 的 XIN（20 脚）和 XOUT（21 脚）上。`})}),`
`,(0,p.jsx)(m.h2,{children:`闪存和 BOOTSEL：程序放在哪`}),`
`,(0,p.jsx)(r,{question:`一块刚买来、从没下载过程序的 Pico，不按任何键直接插到电脑上，电脑会看到什么？`,options:[`什么都没有`,`一个 U 盘`,`一个串口`],answer:1,explain:`一个 U 盘。闪存里没有能用的程序，bootrom 等 0.5 s 找不到，就自己进 USB 启动。`,hints:[`空闪存不等于什么都不跑。RP2040 里固化着一段 bootrom，上电时它先跑。`,``,`Pico 的串口要靠程序开出来，可新板子还没有程序。这时只有 bootrom 在跑，它会做什么？`]}),`
`,(0,p.jsx)(u,{}),`
`,(0,p.jsx)(m.p,{children:`上电那一刻 bootrom 怎么选，全看两件事：BOOTSEL 按没按，闪存里有没有程序。四种组合拨一遍：`}),`
`,(0,p.jsx)(c,{}),`
`,(0,p.jsx)(n,{href:`https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf`,children:(0,p.jsx)(m.p,{children:`找闪存 U3 W25Q16 和它的去耦电容 C15、C18；BOOTSEL 键 SW1、R11 和测试点 TP6 接在 QSPI_SS（RP2040 的 56 脚）上，旁边是没装的 R4。`})}),`
`,(0,p.jsx)(m.h2,{children:`USB 数据线：直接进 RP2040`}),`
`,(0,p.jsx)(r,{question:`USB 设备要在 D+ 上挂一只上拉电阻，电脑才知道插进来一个设备。Pico 的这只上拉电阻在哪？`,options:[`R12`,`Pico 不需要它`,`在 RP2040 芯片里面`],answer:2,explain:`在 RP2040 里面。板上的 R12、R13 是串在线上的 27 Ω，不是上拉。`,hints:[`R12 串在 D+ 线上，两头是 USB 口和 RP2040，没接电源。上拉电阻该接到哪？`,`每个 USB 设备都要这只上拉，Pico 也不例外。板上找不到，它还能在哪？`,``]}),`
`,(0,p.jsx)(f,{}),`
`,(0,p.jsx)(n,{href:`https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf`,children:(0,p.jsx)(m.p,{children:`找 J1、R12、R13 和测试点 TP2、TP3，它们接在 RP2040 的 USB_DP（47 脚）和 USB_DM（46 脚）上。`})}),`
`,(0,p.jsx)(m.h2,{children:`其余：LED、调试口和测试点`}),`
`,(0,p.jsxs)(m.table,{children:[(0,p.jsx)(m.thead,{children:(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.th,{children:`东西`}),(0,p.jsx)(m.th,{children:`位号`}),(0,p.jsx)(m.th,{children:`接在哪`}),(0,p.jsx)(m.th,{children:`读图时注意`})]})}),(0,p.jsxs)(m.tbody,{children:[(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`板载 LED`}),(0,p.jsx)(m.td,{children:`D2、R3 470 Ω`}),(0,p.jsx)(m.td,{children:`GPIO25`}),(0,p.jsx)(m.td,{children:`绿色，GPIO25 高电平时亮；TP5 接在它的阳极上`})]}),(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`SWD 调试口`}),(0,p.jsx)(m.td,{children:`J2`}),(0,p.jsx)(m.td,{children:`SWCLK（24 脚）、GND、SWDIO（25 脚）`}),(0,p.jsx)(m.td,{children:`接调试器下载程序、单步调试，不经过 USB`})]}),(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`测试点`}),(0,p.jsx)(m.td,{children:`TP1–TP6`}),(0,p.jsx)(m.td,{children:`GND、D−、D+、GPIO23、LED、BOOTSEL`}),(0,p.jsx)(m.td,{children:`量信号、焊线用；TP6 就是 BOOTSEL 和 R11 之间的那个点`})]})]})]}),`
`,(0,p.jsx)(m.h2,{children:`排针：引脚都去了哪`}),`
`,(0,p.jsxs)(m.table,{children:[(0,p.jsx)(m.thead,{children:(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.th,{children:`排针`}),(0,p.jsx)(m.th,{children:`引脚`}),(0,p.jsx)(m.th,{children:`读图时注意`})]})}),(0,p.jsxs)(m.tbody,{children:[(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`电源`}),(0,p.jsx)(m.td,{children:`40 VBUS、39 VSYS、37 3V3_EN、36 3V3`}),(0,p.jsx)(m.td,{children:`VSYS 能接 1.8–5.5 V；3V3_EN 接地关掉整块板子；3V3 外接负载建议不超过 300 mA`})]}),(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`地`}),(0,p.jsx)(m.td,{children:`3、8、13、18、23、28、38，另有 33 AGND`}),(0,p.jsx)(m.td,{children:`AGND 是给 ADC 用的地`})]}),(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`GPIO`}),(0,p.jsx)(m.td,{children:`GP0–GP22、GP26–GP28，共 26 个`}),(0,p.jsx)(m.td,{children:`3.3 V 逻辑；GP26–GP28 同时是 ADC0–ADC2`})]}),(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`ADC 参考`}),(0,p.jsx)(m.td,{children:`35 ADC_VREF`}),(0,p.jsx)(m.td,{children:`默认由 3V3 经 200 Ω 滤波而来，可以接外部基准`})]}),(0,p.jsxs)(m.tr,{children:[(0,p.jsx)(m.td,{children:`复位`}),(0,p.jsx)(m.td,{children:`30 RUN`}),(0,p.jsx)(m.td,{children:`接地复位，板上没有复位键`})]})]})]}),`
`,(0,p.jsx)(_,{question:`RP2040 有 GPIO0–GPIO29 共 30 个 GPIO，排针上只引出了 26 个。少的那 4 个去哪了？`,options:[`板子自己用了：PS、USB 检测、LED、VSYS 检测`,`没引出来，空着`,`接到了闪存上`],answer:0,explain:`板子自己用了：GPIO23 控制 U2 的 PS，GPIO24 看 VBUS，GPIO25 点 LED，GPIO29 量 VSYS。闪存走的是 RP2040 单独的 QSPI 脚，不占 GPIO。`,hints:[``,`前面几块电路里出现过几个 GPIO 编号，它们不在排针上。回头数一数是哪几个、各干什么。`,`闪存的六根线是 QSPI_SS、QSPI_SCLK 这些专用脚，不在 GPIO0–29 里。`]}),`
`,(0,p.jsx)(m.h2,{children:`改一改`}),`
`,(0,p.jsx)(m.p,{children:`读懂一块板子，最好的检验是想象改动它会怎样。`}),`
`,(0,p.jsx)(_,{question:`想让 Pico 用一节锂电池供电，同时还能随时插 USB 下载程序。电池最好怎么接？`,options:[`电池正极直接接 VSYS`,`电池串一只肖特基二极管再接 VSYS`,`电池接排针的 3V3 脚`],answer:1,explain:`串一只肖特基二极管。电池和 USB 各经一只二极管汇到 VSYS，谁电压高谁供电，USB 也不会往电池里灌电。直接接 VSYS，插上 USB 时 VBUS 会经 D1 往电池里灌电；接 3V3 是往 U2 的输出倒灌，数据手册明确说不要这样做。`,hints:[`D1 只防 VSYS 倒流进 USB 口。插着 USB 时，VBUS 经 D1 到了 VSYS，还会往哪流？`,``,`3V3 是 U2 的输出，课文说过别从这个脚往板子里灌电。电池该从 U2 的哪一侧接进来？`]}),`
`,(0,p.jsx)(_,{question:`有人嫌 R11 碍事，把它换成一根短路线，让 BOOTSEL 键直接接到 QSPI_SS。会怎样？`,options:[`没区别`,`再也进不了 USB 启动`,`程序跑着时一按 BOOTSEL，SS 这个输出就被短路到地`],answer:2,explain:`SS 被短路到地。启动以后 SS 是 RP2040 驱动闪存片选的输出，按键直接接地等于把输出短路；有 R11 在，按键只是 1 kΩ 的下拉，SS 照样拉得动。上电时按住照样能进 USB 启动，这一点不受影响。`,hints:[`上电那一刻确实没区别。想想程序跑起来以后 SS 由谁驱动，按下按键又会把它接到哪。`,`按键直接接地，拉低 SS 只会更有力，上电时 bootrom 照样看得到。毛病出在启动以后。`,``]}),`
`,(0,p.jsx)(m.h2,{children:`小结`}),`
`,(0,p.jsxs)(m.ul,{children:[`
`,(0,p.jsx)(m.li,{children:`U2 RT6150 是升降压芯片：VSYS 在 1.8–5.5 V 之间都能稳出 3.3 V。EN（3V3_EN）关掉整块板子，PS（GPIO23）在省电的 PFM 和纹波小的 PWM 之间选。`}),`
`,(0,p.jsx)(m.li,{children:`板子自己量电压：GPIO24 看 USB 插没插，GPIO29（ADC3）读 VSYS 的三分之一；Q1 防止断电时经 ADC 脚漏电。`}),`
`,(0,p.jsx)(m.li,{children:`RP2040 只要板子给 3.3 V，1.1 V 核心电压由片内稳压器做，出来绕一圈 1V1 再回去；周围 8 只 100 nF、3 只 2.2 µF。`}),`
`,(0,p.jsx)(m.li,{children:`12 MHz 晶振配两只 15 pF（串联 7.5 pF，加杂散约 10 pF），XOUT 串 1 kΩ 防过驱动；偏偏是 12 MHz，因为 USB 启动要求它。`}),`
`,(0,p.jsx)(m.li,{children:`程序在外置的 QSPI 闪存里。上电先跑 bootrom：SS 被 BOOTSEL 拉低，或者 0.5 s 内找不到程序，就变成 U 盘；R11 1 kΩ 让按键拉不坏 SS。`}),`
`]}),`
`,(0,p.jsx)(h,{title:`图从哪来`,children:(0,p.jsxs)(m.p,{children:[`这一课的电路图按 Raspberry Pi Pico 数据手册附录 B 的原理图（RPI-PICO Rev3）改绘、简化。Raspberry Pi 公开了 Pico 的设计文件，允许为任何目的使用、复制、修改和分发（数据手册 §1.1）。开头框图里的立体板子按 Raspberry Pi 公开的 STEP 3D 模型和设计文件（物料清单）搭成，这些文件公开发布，没有任何限制。数据手册本身以 `,(0,p.jsx)(m.a,{href:`https://creativecommons.org/licenses/by-nd/4.0/deed.zh-hans`,children:`CC BY-ND 4.0`}),` 发布，不允许发布改编后的版本，所以这一课只链接它、不转载原图。Raspberry Pi 是 Raspberry Pi Ltd 的商标。`]})})]})}function h(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,p.jsx)(n,{...e,children:(0,p.jsx)(m,{...e})}):m(e)}function g(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{h as default};