/* jshint -W097 */
// jshint strict:true
/*jslint node: true */
/*jslint esversion: 6 */
'use strict';

var fs = require('fs');
var processMessages = require('./processMessages');

// Minimum time (in seconds) before the file is read again after an error
var MIN_RETRY_DELAY = 5;

function LocalFileTransport(options, protocol) {
    this.options = options;
    this.protocol = protocol;

    this.requestTimer = null;
    this.stopRequests = false;
    this.errorReported = false;

    var self = this;
    this.protocol.setTransportResetCallback(function() {
        self.errorReported = true;
    });
}

LocalFileTransport.prototype.init = function init() {
    this.protocol.initState(); // init State from protocol instance
};

LocalFileTransport.prototype.process = function process() {
    var self = this;
    fs.readFile(this.options.transportLocalFilePath || '', function (error, data) {
        if (self.stopRequests) return;

        var success = false;
        if (!error) {
            success = processMessages(self, data);
        }
        else {
            self.protocol.callUserCallback(error.code === 'ENOENT' ? new Error('File does not exist') : error, null);
        }
        self.scheduleNextRun(success);
    });
};

LocalFileTransport.prototype.scheduleNextRun = function scheduleNextRun(success) {
    if (this.stopRequests) return;
    if (this.options.requestInterval < 0) {
        this.stop();
        return;
    }

    var self = this;
    var delay = success ? this.options.requestInterval : Math.max(this.options.requestInterval, MIN_RETRY_DELAY);
    if (this.options.debug === 2) this.options.logger('SCHEDULE NEXT RUN IN ' + delay + 's');
    this.requestTimer = setTimeout(function() {
        self.protocol.initState(); // reset Protocol instance because it will be a new session
        self.process(); // and read the file again
    }, delay * 1000);
};

LocalFileTransport.prototype.stop = function stop(callback) {
    this.stopRequests = true;
    if (this.requestTimer) clearTimeout(this.requestTimer);
    if (callback) callback();
};

module.exports = LocalFileTransport;
