/*jshint expr: true*/
var net = require('net');
var chai = require('chai');
var expect = chai.expect;
var sinon = require('sinon');
var mock = require('mock-require');
mock('serialport', 'virtual-serialport');

var smlMessage = Buffer.from('1b1b1b1b01010101760700190b4cbead6200620072630101760101070019063f3f8f0b0901454d48000041f045010163662d00760700190b4cbeae620062007263070177010b0901454d48000041f045070100620affff72620165063f2f357777078181c78203ff0101010104454d480177070100000009ff010101010b0901454d48000041f0450177070100010800ff6400018201621e52ff560009247a550177070100010801ff0101621e52ff560009247a550177070100010802ff0101621e52ff5600000000000177070100100700ff0101621b52ff55000016030177078181c78205ff0172620165063f2f3501018302e77ef33ea97bb6bba9bfa4fbd8b9f2ede51207b15acf6b98a237c21ca4982ee3ce18efe8438f1deba9d5c40eb68ae8f201010163574a00760700190b4cbeb16200620072630201710163d658000000001b1b1b1b1a03e566', 'hex');
var d0Message = '/ISk5MT174-0001\r\n\u00021-0:1.8.0*255(000123.456*kWh)\r\n1-0:2.8.0*255(000001.000*kWh)\r\n!\r\n\u0003';

function getOptions(server, protocol, requestInterval) {
    return {
        'protocol': protocol,
        'transport': 'TCPTransport',
        'transportTcpHost': '127.0.0.1',
        'transportTcpPort': server.address().port,
        'requestInterval': requestInterval,
        'obisNameLanguage': 'en',
        'debug': 0
    };
}

describe('test TCPTransport', function() {
    this.timeout(60000);

    it('reports a closed connection and connects again', function(done) {
        var SmartmeterObis = require('../index.js');
        var connections = 0;
        var counter = 0;
        var errors = [];

        var server = net.createServer(function(socket) {
            connections++;
            socket.end(smlMessage);
        });
        server.listen(0, '127.0.0.1', function() {
            var smTransport = SmartmeterObis.init(getOptions(server, 'SmlProtocol', 0), function(err, obisResult) {
                if (err) {
                    errors.push(err.message);
                    return;
                }
                expect(obisResult['1-0:1.8.1*255'].values[0].value).to.be.equal(15338.5557);
                counter++;
            });
            smTransport.process();

            setTimeout(function() {
                expect(connections).to.be.equal(1); // not faster than every 10 seconds
                expect(counter).to.be.equal(1);
                expect(errors.length).to.be.equal(1);
                expect(errors[0]).to.contain('was closed');
            }, 5000);
            setTimeout(function() {
                expect(connections).to.be.equal(2);
                expect(counter).to.be.equal(2);
                smTransport.stop(function() {
                    server.close(done);
                });
            }, 13000);
        });
    });

    it('does not report an error when the connection is closed between two readings', function(done) {
        var SmartmeterObis = require('../index.js');
        var connections = 0;
        var counter = 0;
        var errors = [];

        var server = net.createServer(function(socket) {
            connections++;
            socket.end(smlMessage);
        });
        server.listen(0, '127.0.0.1', function() {
            var smTransport = SmartmeterObis.init(getOptions(server, 'SmlProtocol', 2), function(err) {
                if (err) errors.push(err.message);
                    else counter++;
            });
            smTransport.process();

            setTimeout(function() {
                smTransport.stop(function() {
                    expect(errors).to.be.deep.equal([]);
                    expect(connections).to.be.equal(3);
                    expect(counter).to.be.equal(3);
                    server.close(done);
                });
            }, 5000);
        });
    });

    it('reports a refused connection and connects again', function(done) {
        var SmartmeterObis = require('../index.js');
        var counter = 0;
        var errors = [];

        var server = net.createServer(function(socket) {
            socket.write(smlMessage);
        });
        server.listen(0, '127.0.0.1', function() {
            var options = getOptions(server, 'SmlProtocol', 1);
            server.close(function() {
                var smTransport = SmartmeterObis.init(options, function(err) {
                    if (err) errors.push(err.message);
                        else counter++;
                });
                smTransport.process();

                setTimeout(function() {
                    expect(errors.length).to.be.equal(1);
                    expect(errors[0]).to.contain('ECONNREFUSED');
                    server.listen(options.transportTcpPort, '127.0.0.1');
                }, 3000);
                setTimeout(function() {
                    expect(errors.length).to.be.equal(1);
                    expect(counter).to.be.at.least(1);
                    smTransport.stop(function() {
                        server.close();
                        done();
                    });
                }, 12500);
            });
        });
    });

    it('reports the reason when a host name has several addresses', function(done) {
        var SmartmeterObis = require('../index.js');
        var connect = sinon.stub(net.Socket.prototype, 'connect').callsFake(function() {
            var error = new Error('');
            error.code = 'ECONNREFUSED';
            setImmediate(this.destroy.bind(this, error));
            return this;
        });
        var smTransport = SmartmeterObis.init(getOptions({ address: function() { return { port: 9 }; } }, 'SmlProtocol', 10), function(err) {
            connect.restore();
            smTransport.stop();
            expect(err.message).to.be.equal('Connection to 127.0.0.1:9 failed: ECONNREFUSED');
            done();
        });
        smTransport.process();
    });

    it('waits before it connects again after a message with a wrong checksum', function(done) {
        var SmartmeterObis = require('../index.js');
        var wrongMessage = Buffer.from(smlMessage);
        wrongMessage[200]++;
        var connections = 0;
        var errors = [];

        var server = net.createServer(function(socket) {
            socket.on('error', function() {});
            connections++;
            socket.write(wrongMessage);
        });
        server.listen(0, '127.0.0.1', function() {
            var smTransport = SmartmeterObis.init(getOptions(server, 'SmlProtocol', 0), function(err) {
                errors.push(err.message);
            });
            smTransport.process();

            setTimeout(function() {
                smTransport.stop(function() {
                    expect(connections).to.be.within(2, 3);
                    expect(errors.length).to.be.equal(connections);
                    expect(errors[0]).to.contain('CRC-Check invalid');
                    server.close(done);
                });
            }, 2500);
        });
    });

    [['SmlProtocol', smlMessage], ['D0Protocol', Buffer.from(d0Message)]].forEach(function(setup) {
        it('does not call the callback anymore after stop with ' + setup[0], function(done) {
            var SmartmeterObis = require('../index.js');
            var counter = 0;

            var server = net.createServer(function(socket) {
                socket.on('error', function() {});
                socket.write(Buffer.concat([setup[1], setup[1], setup[1]]));
            });
            server.listen(0, '127.0.0.1', function() {
                var options = getOptions(server, setup[0], 0);
                options.transportTcpMessageTimeout = 500;
                var smTransport = SmartmeterObis.init(options, function() {
                    counter++;
                    smTransport.stop();
                });
                smTransport.process();

                setTimeout(function() {
                    expect(counter).to.be.equal(1);
                    expect(smTransport.messageTimeoutTimer).to.be.null;
                    server.close(done);
                }, 1500);
            });
        });
    });

    ['0', 0].forEach(function(requestInterval) {
        it('reads D0 messages continuously with requestInterval ' + JSON.stringify(requestInterval), function(done) {
            var SmartmeterObis = require('../index.js');
            var counter = 0;
            var timer;

            var server = net.createServer(function(socket) {
                timer = setInterval(function() {
                    socket.write(d0Message);
                }, 200);
            });
            server.listen(0, '127.0.0.1', function() {
                var smTransport = SmartmeterObis.init(getOptions(server, 'D0Protocol', requestInterval), function(err, obisResult) {
                    expect(err).to.be.null;
                    expect(obisResult['1-0:1.8.0*255'].values[0].value).to.be.equal(123.456);
                    counter++;
                });
                smTransport.process();

                setTimeout(function() {
                    clearInterval(timer);
                    expect(counter).to.be.at.least(8);
                    smTransport.stop(function() {
                        server.close(done);
                    });
                }, 2500);
            });
        });
    });
});
