/*jshint expr: true*/
var chai = require('chai');
var expect = chai.expect;
var sinon = require('sinon');
var mock = require('mock-require');
mock('serialport', 'virtual-serialport');

var smlMessage = Buffer.from('1b1b1b1b01010101760700190b4cbead6200620072630101760101070019063f3f8f0b0901454d48000041f045010163662d00760700190b4cbeae620062007263070177010b0901454d48000041f045070100620affff72620165063f2f357777078181c78203ff0101010104454d480177070100000009ff010101010b0901454d48000041f0450177070100010800ff6400018201621e52ff560009247a550177070100010801ff0101621e52ff560009247a550177070100010802ff0101621e52ff5600000000000177070100100700ff0101621b52ff55000016030177078181c78205ff0172620165063f2f3501018302e77ef33ea97bb6bba9bfa4fbd8b9f2ede51207b15acf6b98a237c21ca4982ee3ce18efe8438f1deba9d5c40eb68ae8f201010163574a00760700190b4cbeb16200620072630201710163d658000000001b1b1b1b1a03e566', 'hex');

function getOptions(protocol, transport, requestInterval) {
    return {
        'protocol': protocol,
        'transport': transport,
        'transportSerialPort': '/dev/ir-usb0',
        'transportSerialBaudrate': 9600,
        'requestInterval': requestInterval,
        'obisNameLanguage': 'en',
        'debug': 0
    };
}

describe('test serial port handling', function() {
    var clock, open, SerialPort, SmartmeterObis;
    var results;

    function storeData(err, obisResult) {
        results.push(err ? err.message : obisResult['1-0:1.8.1*255'].values[0].value);
    }

    beforeEach(function() {
        SmartmeterObis = require('../index.js');
        SerialPort = require('virtual-serialport').SerialPort;
        open = sinon.spy(SerialPort.prototype, 'open');
        clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        results = [];
    });

    afterEach(function() {
        clock.restore();
        open.restore();
    });

    // let the events which are emitted in the next tick happen before the time goes on
    async function wait(ms) {
        await new Promise(setImmediate);
        await clock.tickAsync(ms);
        await new Promise(setImmediate);
    }

    it('keeps the port open between two readings with a short requestInterval', async function() {
        var smTransport = SmartmeterObis.init(getOptions('SmlProtocol', 'SerialResponseTransport', 10), storeData);
        smTransport.process();
        await wait(1000);
        smTransport.serialComm.writeToComputer(smlMessage);
        expect(results).to.be.deep.equal([15338.5557]);

        await wait(5000);
        expect(smTransport.serialConnected).to.be.true;
        smTransport.serialComm.writeToComputer(smlMessage); // to be ignored because next reading is after 10s
        smTransport.serialComm.writeToComputer(smlMessage.slice(0, 100));
        expect(results.length).to.be.equal(1);

        await wait(5000);
        smTransport.serialComm.writeToComputer(smlMessage);
        expect(results).to.be.deep.equal([15338.5557, 15338.5557]);
        expect(open.callCount).to.be.equal(1);

        smTransport.stop();
        await wait(0);
        expect(smTransport.serialConnected).to.be.false;
    });

    it('closes the port between two readings with a long requestInterval', async function() {
        var smTransport = SmartmeterObis.init(getOptions('SmlProtocol', 'SerialResponseTransport', 300), storeData);
        smTransport.process();
        await wait(1000);
        smTransport.serialComm.writeToComputer(smlMessage);
        await wait(1000);
        expect(smTransport.serialConnected).to.be.false;

        await wait(300000);
        expect(smTransport.serialConnected).to.be.true;
        smTransport.serialComm.writeToComputer(smlMessage);
        expect(results).to.be.deep.equal([15338.5557, 15338.5557]);
        expect(open.callCount).to.be.equal(2);
        smTransport.stop();
    });

    it('accepts the requestInterval as string', async function() {
        var smTransport = SmartmeterObis.init(getOptions('SmlProtocol', 'SerialResponseTransport', '0'), storeData);
        smTransport.process();
        for (var i = 0; i < 3; i++) {
            await wait(1000);
            smTransport.serialComm.writeToComputer(smlMessage);
        }
        expect(results).to.be.deep.equal([15338.5557, 15338.5557, 15338.5557]);
        expect(open.callCount).to.be.equal(1);
        smTransport.stop();
    });

    it('reports a disconnected device and opens the port again', async function() {
        var smTransport = SmartmeterObis.init(getOptions('SmlProtocol', 'SerialResponseTransport', 0), storeData);
        smTransport.process();
        await wait(1000);
        smTransport.serialComm.isOpen = false;
        smTransport.serialComm.emit('close', new Error('Resource gone'));
        expect(results).to.be.deep.equal(['Serial port /dev/ir-usb0 was disconnected: Resource gone']);

        await wait(9000);
        expect(open.callCount).to.be.equal(1);
        await wait(2000);
        expect(open.callCount).to.be.equal(2);
        smTransport.serialComm.writeToComputer(smlMessage);
        expect(results[1]).to.be.equal(15338.5557);
        smTransport.stop();
    });

    [
        ['SmlProtocol', 'SerialResponseTransport', 1],
        ['D0Protocol', 'SerialRequestResponseTransport', 1],
        ['D0Protocol', 'SerialRequestResponseTransport', 300]
    ].forEach(function(setup) {
        it('reports the error when the port can not be opened and tries again with ' + setup[1] + ' and requestInterval ' + setup[2], async function() {
            open.restore();
            open = sinon.stub(SerialPort.prototype, 'open').callsFake(function(callback) {
                process.nextTick(callback, new Error('No such file or directory'));
            });
            var smTransport = SmartmeterObis.init(getOptions(setup[0], setup[1], setup[2]), storeData);
            smTransport.process();
            await wait(9000);
            expect(results).to.be.deep.equal(['Can not open serial port /dev/ir-usb0: No such file or directory']);
            await wait(2000);
            expect(open.callCount).to.be.equal(2);

            open.restore();
            open = sinon.spy(SerialPort.prototype, 'open');
            await wait(10000);
            expect(open.callCount).to.be.equal(1);
            expect(smTransport.serialConnected).to.be.true;
            expect(results.length).to.be.equal(2);
            smTransport.stop();
        });
    });

    it('reports a disconnected device while the response of a D0 device is processed', async function() {
        var smTransport = SmartmeterObis.init(getOptions('D0Protocol', 'SerialRequestResponseTransport', 1), storeData);
        smTransport.process();
        await wait(1000);
        smTransport.serialComm.writeToComputer(Buffer.from('/ISk5MT174-0001\r\n'));
        await wait(100);
        smTransport.serialComm.isOpen = false;
        smTransport.serialComm.emit('close', new Error('Resource gone'));
        await wait(9000);
        expect(results).to.be.deep.equal(['Serial port /dev/ir-usb0 was disconnected: Resource gone']);
        expect(open.callCount).to.be.equal(1);

        await wait(2000);
        expect(open.callCount).to.be.equal(2);
        smTransport.serialComm.writeToComputer(Buffer.from('/ISk5MT174-0001\r\n'));
        await wait(1000);
        smTransport.serialComm.writeToComputer(Buffer.from('\u00021-0:1.8.1*255(000123.456*kWh)\r\n!\r\n\u0003\u0000'));
        expect(results.slice(1)).to.be.deep.equal([123.456]);
        smTransport.stop();
    });

    [
        ['SmlProtocol', 'SerialResponseTransport'],
        ['D0Protocol', 'SerialRequestResponseTransport']
    ].forEach(function(setup) {
        it('closes the port when stop is called while it is opening with ' + setup[1], async function() {
            open.restore();
            var openPort = SerialPort.prototype.open;
            open = sinon.stub(SerialPort.prototype, 'open').callsFake(function(callback) {
                setTimeout(openPort.bind(this, callback), 10);
            });
            var smTransport = SmartmeterObis.init(getOptions(setup[0], setup[1], 1), storeData);
            var port = smTransport.serialComm;
            var close = sinon.spy(port, 'close');
            smTransport.process();
            smTransport.stop();
            await wait(300000);
            expect(close.callCount).to.be.equal(1);
            expect(port.isOpen).to.be.false;
            expect(open.callCount).to.be.equal(1);
            expect(results).to.be.deep.equal([]);
        });

        it('stays stopped when stop is called while the port is closed after an error with ' + setup[1], async function() {
            var smTransport = SmartmeterObis.init(getOptions(setup[0], setup[1], 1), storeData);
            var closePort = smTransport.serialComm.close;
            smTransport.serialComm.close = function(callback) {
                setTimeout(closePort.bind(this, callback), 10);
            };
            smTransport.process();
            await clock.tickAsync(120500); // message timeout
            while (results.length === 0) await clock.tickAsync(1);
            smTransport.stop();
            await wait(300000);
            expect(results).to.be.deep.equal(['No or too long answer from Serial Device after last request.']);
            expect(open.callCount).to.be.equal(1);
        });
    });

    [[300, 3], [-1, 2]].forEach(function(setup) {
        it('respects requestInterval ' + setup[0] + ' when data are received before the sign-on message is sent', async function() {
            var options = getOptions('D0Protocol', 'SerialRequestResponseTransport', setup[0]);
            options.protocolD0WakeupCharacters = 40;
            var smTransport = SmartmeterObis.init(options, storeData);
            var write = sinon.stub(SerialPort.prototype, 'write').callsFake(function(data, callback) {
                setTimeout(function(port) {
                    if (port.isOpen) port.writeToComputer(Buffer.from('\0'));
                }, 10, this);
                callback();
            });
            smTransport.process();
            await wait(400000);
            write.restore();
            expect(results.length).to.be.equal(setup[1]);
            expect(open.callCount).to.be.equal(setup[1]);
            smTransport.stop();
        });
    });

    it('does not report a timeout after stop is called in the callback', async function() {
        var smTransport = SmartmeterObis.init(getOptions('D0Protocol', 'SerialResponseTransport', 0), function(err) {
            results.push(err && err.message);
            smTransport.stop();
        });
        smTransport.process();
        await wait(1000);
        smTransport.serialComm.writeToComputer(Buffer.from('/ISk5MT174-0001\r\n'));
        if (smTransport.serialComm) smTransport.serialComm.writeToComputer(Buffer.from('\u0002ABCDEF\r\n!\r\n\u0003\u0000'));
        await wait(300000);
        expect(results.length).to.be.equal(1);
        expect(smTransport.messageTimeoutTimer).to.be.null;
    });
});
